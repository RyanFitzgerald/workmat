// The package types only describe the full entry point. The parser and walker
// entry points omit the Node-only MDN data loader from our desktop bundle.
declare module 'css-tree/parser' {
  export { parse as default } from 'css-tree'
}
declare module 'css-tree/walker' {
  export { walk as default } from 'css-tree'
}
