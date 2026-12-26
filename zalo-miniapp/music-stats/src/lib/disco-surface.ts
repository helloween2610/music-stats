// All 288 lamps share one draw. Only two values per frequency band change.
export function discoSurface(canvas: HTMLCanvasElement, channels: HTMLElement[], colors: string[], rows: number, rowGap: number, idleOpacity: number) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false });
  const count = colors.length;
  if (!gl || channels.length !== 2) return null;
  const vertex = `#version 300 es
    precision highp float;
    uniform vec4 bounds[2];
    uniform vec2 bands[${count*2}];
    uniform vec3 palette[${colors.length}];
    out vec2 local;
    flat out vec3 ink;
    flat out float intensity;
    const float stepX = 296.0 / ${count}.0;
    const float stepY = 170.0 / ${rows}.0;
    void main(){
      int row = gl_InstanceID % ${rows};
      int band = gl_InstanceID / ${rows};
      int ch = band / ${count};
      int b = band % ${count};
      local = vec2(gl_VertexID & 1, gl_VertexID >> 1);
      vec2 point = vec2(12.0-float(ch)*12.0+(float(b)+0.16+local.x*0.68)*stepX,
        170.0-(float(row)+1.0)*stepY+${rowGap/2}+local.y*(stepY-${rowGap}.0));
      vec2 pos = bounds[ch].xy + bounds[ch].zw * point / vec2(308,170);
      gl_Position = vec4(pos*vec2(2,-2)+vec2(-1,1),0,1);
      vec2 state = bands[band];
      intensity = mix(${idleOpacity},1.0,smoothstep(0.0,1.0,state.x*${rows}.0-float(row))*(0.72+0.28*state.y));
      ink = palette[b];
    }`;
  const fragment = `#version 300 es
    precision mediump float;
    in vec2 local;
    flat in vec3 ink;
    flat in float intensity;
    out vec4 pixel;
    void main(){
      vec2 halfSize = vec2(296.0/${count}.0*0.34,(170.0/${rows}.0-${rowGap}.0)*0.5);
      vec2 q = abs(local*2.0-1.0)*halfSize-halfSize+1.0;
      float d = length(max(q,0.0))+min(max(q.x,q.y),0.0)-1.0;
      float coverage = clamp(0.5-d/max(fwidth(d),0.001),0.0,1.0);
      float edge = clamp(min(local.x,1.0-local.x)/0.3,0.0,1.0);
      pixel = vec4(ink*intensity*mix(0.8,1.0,edge)*coverage,1.0);
    }`;
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  gl.useProgram(program);
  const state = new Float32Array(4*count);
  const bands = gl.getUniformLocation(program, 'bands[0]');
  const bounds = gl.getUniformLocation(program, 'bounds[0]');
  const palette = gl.getUniformLocation(program, 'palette[0]');
  const swatch = document.createElement('canvas');
  swatch.width = colors.length; swatch.height = 1;
  const ctx = swatch.getContext('2d')!;
  function updateColors() {
    const rgb = new Float32Array(3*colors.length);
    colors.forEach((color,b) => {
      canvas.style.color = color;
      ctx.fillStyle = getComputedStyle(canvas).color;
      ctx.fillRect(b,0,1,1);
    });
    const pixels = ctx.getImageData(0,0,colors.length,1).data;
    for(let b=0;b<colors.length;b++)for(let k=0;k<3;k++)rgb[b*3+k]=pixels[b*4+k]/255;
    gl!.uniform3fv(palette,rgb);
  }
  function resize() {
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    canvas.width = Math.max(1, Math.round(box.width));
    canvas.height = Math.max(1, Math.round(box.height));
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform4fv(bounds, channels.flatMap(node => {
      const r=node.getBoundingClientRect();
      return [(r.left-box.left)/box.width,(r.top-box.top)/box.height,r.width/box.width,r.height/box.height];
    }));
  }
  updateColors(); resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas); channels.forEach(node=>observer.observe(node));
  const theme = new MutationObserver(updateColors);
  for(const node of [document.documentElement, document.body])theme.observe(node,{attributes:true,attributeFilter:['class','style']});
  return {
    paint(levels:number[][],pulses:number[][]) {
      for(let ch=0;ch<2;ch++)for(let b=0;b<count;b++){
        const i=(ch*count+b)*2;
        state[i]=levels[ch][b]; state[i+1]=pulses[ch][b];
      }
      gl.uniform2fv(bands,state);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,count*rows*2);
    },
    dispose() { observer.disconnect(); theme.disconnect(); gl.deleteProgram(program); gl.getExtension('WEBGL_lose_context')?.loseContext(); }
  };
}
