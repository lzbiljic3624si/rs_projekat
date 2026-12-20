'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { findOnPath, detectMainClass, detectPackage } = require('./java-toolchain');
const { isFile, readJson } = require('./run-target');

const windows = process.platform === 'win32';

function javaBuildCommand(kind, cwd, args, env, assertRun) {
  const tool = kind === 'maven' ? 'mvn' : 'gradle';
  const suffix = windows ? (kind === 'maven' ? '.cmd' : '.bat') : '';
  const wrapper = path.join(cwd, tool + 'w' + suffix);
  const projectWrapper = isFile(wrapper);
  const executable = projectWrapper ? wrapper : pathDirectories(env).map((dir) => path.join(dir, tool + suffix)).find(isFile);
  if (!executable) throw new Error(`Nedostaje ${tool + suffix}. Dodajte Maven ili Gradle u PATH ili priložite wrapper projektu.`);
  if (projectWrapper) assertRun(wrapper);
  const command = [tool, ...args].join(' ');
  if (!windows) return projectWrapper ? ['/bin/sh', [executable, ...args], { command }] : [executable, args, { command }];
  if (/["%!\r\n]/.test(executable) || args.some((arg) => !/^[\p{L}\p{N}_.=$:-]+$/u.test(arg))) {
    throw new Error('Putanja alata ili naziv Java klase nije podržan na Windows-u.');
  }
  const shell = path.join(env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows', 'System32', 'cmd.exe');
  return [shell, ['/d', '/s', '/c', `""${executable}" ${args.join(' ')}"`], {
    command, windowsVerbatimArguments: true,
  }];
}

function pathDirectories(env) {
  return (env.PATH || env.Path || '').split(path.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1')).filter(path.isAbsolute);
}

function need(names, install, env) {
  for (const name of names) {
    const exe = findOnPath(name, env);
    if (exe) return path.resolve(exe);
  }
  throw new Error(`Nedostaje ${names.join(' ili ')}. Instalirajte ${install} i dodajte alat u PATH.`);
}

function npmCli(node, env) {
  const roots = [path.dirname(node), ...pathDirectories(env)];
  return roots.map((dir) => path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js')).find(isFile);
}

function kotlinCompiler(env) {
  if (!windows) return [need(['kotlinc'], 'Kotlin compiler', env), []];
  const roots = [env.KOTLIN_HOME, ...pathDirectories(env).map((dir) => path.dirname(dir))];
  const home = roots.find((dir) => dir && isFile(path.join(dir, 'bin', 'kotlinc.bat')) &&
    isFile(path.join(dir, 'lib', 'kotlin-compiler.jar')));
  if (!home) throw new Error('Nedostaje kotlinc. Instalirajte Kotlin compiler i podesite KOTLIN_HOME ili dodajte njegov bin folder u PATH.');
  const java = env.JAVA_HOME && path.join(env.JAVA_HOME, 'bin', 'java.exe');
  return [java && isFile(java) ? java : need(['java'], 'JDK', env),
    ['-cp', path.join(home, 'lib', '*'), 'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', '-kotlin-home', home]];
}

async function cmakeTarget(buildDir, file, cwd) {
  const reply = path.join(buildDir, '.cmake', 'api', 'v1', 'reply');
  const index = (await fs.readdir(reply)).find((name) => /^index-.*\.json$/.test(name));
  if (!index) throw new Error('CMake nije vratio opis projekta. Potreban je CMake 3.14 ili noviji.');
  const model = readJson(path.join(reply, readJson(path.join(reply, index)).reply['codemodel-v2'].jsonFile));
  const config = model.configurations.find((entry) => entry.name === 'Release') || model.configurations[0];
  const targets = config.targets.map(({ jsonFile }) => readJson(path.join(reply, jsonFile)))
    .filter((target) => target.type === 'EXECUTABLE' && target.artifacts?.length);
  const sameFile = (source) => path.relative(file, path.resolve(cwd, source.path)) === '';
  const matches = targets.filter((target) => target.sources?.some(sameFile));
  const candidates = matches.length ? matches : targets;
  if (candidates.length === 1) return { target: candidates[0], config: config.name };
  if (!candidates.length) throw new Error('CMake projekat nema izvršni cilj (add_executable).');
  throw new Error(`Više CMake izvršnih ciljeva odgovara fajlu. Otvorite izvor konkretnog cilja. Ciljevi: ${candidates.map((target) => target.name).join(', ')}.`);
}

async function cmakeConfigureArgs(args, cmake, step) {
  const listing = await step('compile', cmake, ['--list-presets=configure'], { capture: true });
  if (listing.code !== 0) throw new Error('Proverite CMakePresets.json i verziju CMake-a.');
  const presets = [...listing.output.matchAll(/^\s+"([^"]+)"/gm)].map((match) => match[1]);
  const preset = presets.includes('default') ? 'default' : presets[0];
  if (presets.length > 1 && preset !== 'default') {
    throw new Error(`Više CMake konfiguracija je dostupno: ${presets.join(', ')}. Dodajte preset „default” sa željenom konfiguracijom.`);
  }
  return preset ? ['--preset', preset, ...args] : [...args, '-DCMAKE_BUILD_TYPE=Release'];
}

async function runCommands(target, { env, step, temp, assertRun }) {
  const { kind, file, cwd } = target;
  const run = (exe, args, options) => step('run', exe, args, options);
  const build = (exe, args) => step('compile', exe, args);
  const tool = (name, install) => need([name], install, env);
  const ext = path.extname(file).toLowerCase();

  switch (kind) {
    case 'maven':
    case 'gradle': {
      const maven = kind === 'maven';
      const offline = target.offline ? [maven ? '-o' : '--offline'] : [];
      const args = maven ? ['-B', ...offline] : ['--no-daemon', '--console=plain', ...offline];
      if (target.mode === 'test') args.push('test');
      else if (target.mode === 'build') args.push(maven ? 'test-compile' : 'testClasses');
      else if (maven) {
        const source = await fs.readFile(file, 'utf8');
        const main = detectMainClass(source, path.basename(file, ext));
        const pkg = detectPackage(source);
        args.push('compile', 'exec:java', '-Dexec.mainClass=' + (pkg ? pkg + '.' : '') + main);
      } else args.push('run');
      const [exe, flags, options] = javaBuildCommand(kind, cwd, args, env, assertRun);
      return step(target.mode === 'build' ? 'compile' : 'run', exe, flags, {
        ...options, failure: maven
          ? 'Proverite pom.xml, instalaciju Maven-a i lokalne zavisnosti. Pokretanje zahteva exec-maven-plugin.'
          : 'Proverite Gradle, lokalne zavisnosti i application plugin za pokretanje.',
      });
    }
    case 'python': {
      const python = target.interpreter || need(windows ? ['python', 'python3'] : ['python3', 'python'], 'Python 3', env);
      const version = await step('run', python, ['--version'], { capture: true });
      if (version.code !== 0 || !/^Python 3\./m.test(version.output)) throw new Error('Potreban je Python 3. Proverite PATH ili virtuelno okruženje projekta.');
      return run(python, ['-u', file]);
    }
    case 'php':
      return run(tool('php', 'PHP CLI'), [file]);
    case 'node':
      return run(tool('node', 'Node.js'), [file]);
    case 'go':
      return run(tool('go', 'Go'), ['run', target.package ? '.' : file]);
    case 'dotnet': {
      const dotnet = tool('dotnet', '.NET SDK 10+');
      return run(dotnet, target.project ? ['run', '--project', target.project] : ['run', '--file', file],
        { failure: target.project ? '.NET projekat zahteva odgovarajući .NET SDK i zavisnosti.' : 'Za pokretanje pojedinačnog .cs fajla potreban je .NET SDK 10 ili noviji.' });
    }
    case 'tsx': {
      const bundledCli = path.resolve(__dirname, '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');
      const localCli = target.cli || (isFile(bundledCli) && bundledCli);
      if (localCli) return run(tool('node', 'Node.js'), [localCli, file]);
      if (windows) {
        const node = tool('node', 'Node.js');
        const roots = [env.APPDATA && path.join(env.APPDATA, 'npm'), path.dirname(node), ...pathDirectories(env)];
        const cli = roots.filter(Boolean).map((dir) =>
          path.join(dir, 'node_modules', 'tsx', 'dist', 'cli.mjs')).find(isFile);
        if (cli) return run(node, [cli, file]);
      }
      return run(tool('tsx', 'tsx (npm install -D tsx u projektu ili npm install -g tsx)'), [file]);
    }
    case 'web': {
      const args = ['run', target.script];
      const options = { server: true, failure: `Proverite ${target.framework} zavisnosti iz package.json i instalirajte ih komandom npm install u ${cwd}.` };
      if (!windows) return run(tool('npm', 'Node.js sa npm-om'), args, options);
      const node = tool('node', 'Node.js sa npm-om');
      const npm = npmCli(node, env);
      if (!npm) throw new Error('Nedostaje npm (npm-cli.js). Instalirajte Node.js sa npm-om i dodajte ga u PATH.');
      return run(node, [npm, ...args], { ...options, command: `npm ${args.join(' ')}` });
    }
    case 'native': {
      const cc = ext === '.c' ? ['gcc', 'clang'] : ['g++', 'clang++'];
      const compiler = need(cc, 'GCC ili Clang', env);
      const executable = path.join(await temp(), windows ? 'program.exe' : 'program');
      const result = await build(compiler, [file, '-o', executable]);
      return result.code === 0 ? run(executable, []) : result;
    }
    case 'kotlin': {
      const [compiler, args] = kotlinCompiler(env);
      if (ext === '.kts') return run(compiler, [...args, '-script', file]);
      const javaHome = env.JAVA_HOME && path.join(env.JAVA_HOME, 'bin', windows ? 'java.exe' : 'java');
      const java = javaHome && isFile(javaHome) ? javaHome : tool('java', 'JDK');
      const jar = path.join(await temp(), 'program.jar');
      const result = await build(compiler, [...args, file, '-include-runtime', '-d', jar]);
      return result.code === 0 ? run(java, ['-jar', jar]) : result;
    }
    case 'cmake': {
      const cmake = tool('cmake', 'CMake i GCC ili Clang');
      const dir = await temp();
      const query = path.join(dir, '.cmake', 'api', 'v1', 'query');
      await fs.mkdir(query, { recursive: true });
      await fs.writeFile(path.join(query, 'codemodel-v2'), '');
      const sourceAndBuild = ['-S', cwd, '-B', dir];
      const args = target.presets ? await cmakeConfigureArgs(sourceAndBuild, cmake, step)
        : [...sourceAndBuild, '-DCMAKE_BUILD_TYPE=Release'];
      const configure = await step('compile', cmake, args, { failure:
        'Proverite da li su instalirani kompajler (GCC, Clang ili onaj koji projekat traži) i alat za izabrani CMake generator.' });
      if (configure.code !== 0) return configure;
      const { target: executable, config } = await cmakeTarget(dir, file, cwd);
      const buildArgs = ['--build', dir, '--target', executable.name];
      if (config) buildArgs.push('--config', config);
      const result = await build(cmake, buildArgs);
      return result.code === 0 ? run(path.resolve(dir, executable.artifacts[0].path), []) : result;
    }
  }
}

module.exports = { runCommands, javaBuildCommand };
