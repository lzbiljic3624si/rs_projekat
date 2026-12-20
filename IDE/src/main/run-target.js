'use strict';

const fs = require('node:fs');
const path = require('node:path');

const WEB = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx']);
const NATIVE = new Set(['.c', '.cpp', '.cc', '.cxx']);
const LANGUAGES = new Map([
  ['.java', 'java'], ['.cs', 'dotnet'], ['.py', 'python'], ['.php', 'php'],
  ['.go', 'go'], ['.kt', 'kotlin'], ['.kts', 'kotlin'],
  ['.js', 'node'], ['.mjs', 'node'], ['.cjs', 'node'], ['.ts', 'tsx'],
  ...Array.from(NATIVE, (ext) => [ext, 'native']),
]);
const SOURCE_EXTENSIONS = [...new Set([...LANGUAGES.keys(), ...WEB])].map((ext) => ext.slice(1));

function isFile(file) {
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Ne mogu da pročitam ${file} (${error.message}).`);
  }
}

function webProject(directory, projectFile) {
  const manifest = projectFile('package.json');
  if (!manifest) return null;
  const pkg = readJson(manifest);
  const dependencies = { ...pkg?.dependencies, ...pkg?.devDependencies, ...pkg?.peerDependencies };
  const angular = dependencies['@angular/core'] || projectFile('angular.json');
  if (!angular && !dependencies.react && !dependencies['react-dom'] && !dependencies.next) return null;
  const framework = angular ? 'Angular' : 'React';
  const script = (angular ? ['start', 'dev'] : ['dev', 'start'])
    .find((name) => typeof pkg?.scripts?.[name] === 'string' && pkg.scripts[name].trim());
  if (!script) throw new Error(`${framework} projekat u ${directory} nema razvojnu skriptu „dev” ili „start” u package.json.`);
  return { kind: 'web', framework, script, cwd: directory };
}

function resolveTarget(file, { canInspect, assertProjectFile }, mode = 'run') {
  const ext = path.extname(file).toLowerCase();
  const cwd = path.dirname(file);
  const kind = LANGUAGES.get(ext);
  const standalone = { kind, file, cwd };

  let cmake;
  let tsx;
  for (let dir = cwd; canInspect(dir); dir = path.dirname(dir)) {
    // Go and Python metadata changes how the active source is run, even from a subdirectory.
    const projectFile = (name) => {
      const target = path.join(dir, name);
      if (isFile(target)) return assertProjectFile(target);
      return null;
    };
    if (kind === 'java') {
      if (projectFile('pom.xml')) return { kind: 'maven', file, cwd: dir, mode };
      if (['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'].some(projectFile)) {
        return { kind: 'gradle', file, cwd: dir, mode };
      }
    }
    if (WEB.has(ext)) {
      const project = webProject(dir, projectFile);
      if (project) return { ...project, file };
    }
    if (NATIVE.has(ext)) {
      const config = projectFile('CMakeLists.txt');
      if (config) {
        const presets = ['CMakePresets.json', 'CMakeUserPresets.json'].map(projectFile).some(Boolean);
        cmake = { kind: 'cmake', cwd: dir, file, presets };
        if (/^\s*project\s*\(/im.test(fs.readFileSync(config, 'utf8'))) return cmake;
      }
    }
    if (kind === 'dotnet') {
      const projects = fs.readdirSync(dir, { withFileTypes: true })
        .filter((entry) => !entry.isDirectory() && /\.csproj$/i.test(entry.name))
        .map((entry) => projectFile(entry.name)).filter(Boolean);
      if (projects.length > 1) {
        throw new Error(`Više .csproj projekata u ${dir}. Otvorite fajl u folderu konkretnog projekta. Projekti: ${projects.map((p) => path.basename(p)).join(', ')}.`);
      }
      if (projects.length === 1) return { ...standalone, cwd: dir, project: projects[0] };
    }
    if (kind === 'go' && projectFile('go.mod')) return { ...standalone, package: true };
    if (kind === 'python') {
      const interpreter = ['.venv', 'venv'].map((name) => path.join(dir, name,
        ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']))).find(isFile);
      if (interpreter) return { ...standalone, interpreter };
    }
    if (kind === 'tsx' && !tsx) tsx = projectFile(path.join('node_modules', 'tsx', 'dist', 'cli.mjs'));
    if (dir === path.dirname(dir)) break;
  }
  if (cmake) return cmake;
  if (kind === 'java' && mode !== 'run') throw new Error('Otvorite Java fajl u Maven ili Gradle projektu.');
  if (tsx) return { ...standalone, cli: tsx };
  if (kind) return standalone;
  if (WEB.has(ext)) throw new Error('Otvorite folder React ili Angular projekta sa package.json da biste pokrenuli ovaj fajl.');
  throw new Error(`F5 ne podržava ${ext || 'fajlove bez ekstenzije'}.`);
}

module.exports = { resolveTarget, isFile, readJson, SOURCE_EXTENSIONS };
