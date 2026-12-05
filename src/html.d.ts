declare module '*.html' {
  const content: string;
  export default content;
}

declare module '*.css' {
  const content: string;
  export default content;
}

// テストで、Scriptable のスクリプトを文字列として読む
declare module '*?raw' {
  const content: string;
  export default content;
}
