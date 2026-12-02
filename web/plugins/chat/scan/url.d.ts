// fork: Scan's vendored OpenCV (detect.ts): Vite's `?url` import gives the copied file's address, nothing more
declare module '*?url' {
  const url: string
  export default url
}
