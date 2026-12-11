'use strict';

const path = require('node:path');

const localToolsDirectory = path.resolve(__dirname, '..', '..', '.local-tools');

function withLocalTools(env = process.env) {
  const directories = [env.PATH || env.Path, path.join(localToolsDirectory, 'bin'), path.join(localToolsDirectory, 'go', 'bin')];
  return { ...env, PATH: directories.filter(Boolean).join(path.delimiter) };
}

module.exports = { localToolsDirectory, withLocalTools };
