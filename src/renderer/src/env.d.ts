
/** Binary assets inlined as data URLs (vite ?inline), e.g. bundled 3D models. */
declare module '*.glb?inline' {
  const src: string;
  export default src;
}
