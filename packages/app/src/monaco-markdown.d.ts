declare module 'monaco-editor/base/common/marked/marked.js' {
  export function parse(text: string, options: { async: false; gfm: boolean }): string;
}

declare module 'monaco-editor/base/browser/dompurify/dompurify.js' {
  const purifier: {
    sanitize(node: DocumentFragment, options: {
      RETURN_DOM_FRAGMENT: true; ALLOWED_TAGS: string[]; ALLOWED_ATTR: string[];
      ALLOW_DATA_ATTR: false; ALLOW_ARIA_ATTR: false;
    }): DocumentFragment;
  };
  export default purifier;
}
