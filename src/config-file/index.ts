// Stand-alone config-file discovery and loading: this folder imports only
// node: built-ins and its own files, so it can move out as its own package.
export { findConfigFile } from './find.ts';
export type { FindConfigFileOptions } from './find.ts';
export { loadConfigFile } from './load.ts';
export type { LoadedConfigFile, LoadConfigFileOptions } from './load.ts';
export { usesEsModuleSyntax } from './module-type.ts';
