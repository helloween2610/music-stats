// The indices and strand styles are fixed. Only the two edges and trailing line
// change per frame, so each channel uploads three heights per sample.
export function ribbonSurface(canvas:HTMLCanvasElement,count:number,strands:number) {
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,depth:false,stencil:false});
  if(!gl)return null;
  const vertex=`#version 300 es
    precision highp float;
    layout(location=0) in vec4 mesh;
    uniform vec3 samples[${2*(count+1)}];
    uniform vec2 size;
    int base;
    float channel,kind;
    flat out vec3 color;
    out float opacity,fillRatio,edgeFade;

    vec2 point(int i){
      float x=float(i)/float(${count-1});
      vec3 h=samples[base+i];
      float y=h.x;
      if(kind==0.) y=h.z;
      if(kind==1.) y=mesh.w<0.?h.x:h.y;
      if(kind==2.) y=mix(h.x,h.y,mesh.z)+12.*sin(mesh.z*3.14159265)*sin(x*6.28318531+channel);
      return vec2(x,y/170.)*size;
    }
    vec2 curvePoint(float x){
      int i=min(int(floor(x)),${count-2});
      float t=x-float(i);
      vec2 a=point(i), b=point(i+1);
      vec2 m=i==0?b-a:.5*(b-point(i-1));
      vec2 n=i==${count-2}?b-a:.5*(point(i+2)-a);
      return mix(a,b,t)+t*(1.-t)*((1.-t)*(m-(b-a))+t*((b-a)-n));
    }
    void main(){
      channel=step(4.,mesh.y);
      color=mix(vec3(222.,184.,91.),vec3(110.,176.,127.),channel)/255.;
      base=int(channel)*${count+1};
      kind=mesh.y-channel*4.;
      vec3 state=samples[base+${count}];
      vec2 fillBounds=state.xy;
      float pulse=state.z;
      int i=int(mesh.x);
      edgeFade=clamp(min(mesh.x,float(${count-1})-mesh.x)/(0.12*float(${count-1})),0.,1.);
      vec2 p=kind==3.?curvePoint(mesh.x):point(i);
      fillRatio=(p.y/size.y*170.-fillBounds.x)/max(.00001,fillBounds.y-fillBounds.x);
      opacity=1.;
      if(kind==1.) opacity=.5+.18*pulse;
      else {
        float width=2.35+.5*pulse;
        if(kind==0.){width=2.5;opacity=.12;}
        if(kind==2.){width=.65;opacity=.55*pow(1.-mesh.z+1./float(${strands-1}),2.);}
        vec2 before=point(max(i-1,0)),after=point(min(i+1,${count-1}));
        if(kind==3.){
          before=curvePoint(max(0.,mesh.x-.25));
          after=curvePoint(min(float(${count-1}),mesh.x+.25));
        }
        vec2 left=normalize(mesh.x==0.?after-p:p-before);
        vec2 right=normalize(mesh.x==float(${count-1})?p-before:after-p);
        // Turning angle per CSS pixel makes the taper independent of sample spacing.
        if(kind==3. && i>0 && i<${count-1}){
          float curvature=2.*length(right-left)/max(1.,length(p-before)+length(after-p));
          width*=1.-.38*smoothstep(.003,.045,curvature);
        }
        vec2 t=normalize(left+right);
        p+=mesh.w*.5*width*vec2(-t.y,t.x)/max(.25,dot(t,left));
        fillRatio=-2.;
      }
      gl_Position=vec4(p/size*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
    }`;
  const fragment=`#version 300 es
    precision highp float;
    flat in vec3 color;
    in float opacity,fillRatio,edgeFade;

    out vec4 pixel;
    void main(){
      float a=opacity*edgeFade;
      if(fillRatio>=-1.)a*=fillRatio<.5?mix(.18,.4,clamp(fillRatio*2.,0.,1.)):mix(.4,.15,clamp(fillRatio*2.-1.,0.,1.));
      pixel=vec4(color*a,a);
    }`;
  const program=gl.createProgram()!;
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const){
    const shader=gl.createShader(type)!;
    gl.shaderSource(shader,source);gl.compileShader(shader);
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){gl.deleteProgram(program);return null;}
  const mesh:number[]=[];
  // Join the ordered triangle strips with degenerate triangles.
  function strip(kind:number,mix:number){
    if(mesh.length)mesh.push(...mesh.slice(-4),0,kind,mix,-1);
    const divisions=kind%4===3?4:1;
    for(let j=0;j<=(count-1)*divisions;j++)mesh.push(j/divisions,kind,mix,-1,j/divisions,kind,mix,1);
  }
  for(const offset of [0,4]){
    strip(offset,0);strip(offset+1,0);
    for(let n=1;n<strands;n++)strip(offset+2,n/(strands-1));
    strip(offset+3,0);
  }
  const buffer=gl.createBuffer();
  gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(mesh),gl.STATIC_DRAW);
  gl.vertexAttribPointer(0,4,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(0);
  gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  const loc=(name:string)=>gl.getUniformLocation(program,name);
  const points=loc('samples[0]'),size=loc('size');
  const values=new Float32Array((count+1)*6);
  function resize(){
    const box=canvas.getBoundingClientRect();
    const scale=Math.min(2.5,devicePixelRatio);
    canvas.width=Math.max(1,Math.round(box.width*scale));
    canvas.height=Math.max(1,Math.round(box.height*scale));
    gl!.viewport(0,0,canvas.width,canvas.height);gl!.uniform2f(size,Math.max(1,box.width),Math.max(1,box.height));
  }
  const observer=new ResizeObserver(resize);observer.observe(canvas);resize();
  return {
    paint(ch:number,upper:number[],lower:number[],trail:number[],pulse:number){
      const offset=ch*(count+1)*3;
      let min=Infinity,max=-Infinity;
      for(let i=0;i<count;i++){
        values[offset+i*3]=upper[i];values[offset+i*3+1]=lower[i];values[offset+i*3+2]=trail[i];
        min=Math.min(min,upper[i],lower[i]);max=Math.max(max,upper[i],lower[i]);
      }
      const state=offset+count*3;
      values[state]=min;values[state+1]=max;values[state+2]=pulse;
      if(ch===0)return;
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform3fv(points,values);gl.drawArrays(gl.TRIANGLE_STRIP,0,mesh.length/4);
    },
    dispose(){observer.disconnect();gl.deleteBuffer(buffer);gl.deleteProgram(program);}
  };
}
