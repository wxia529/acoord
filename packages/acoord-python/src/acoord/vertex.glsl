in vec3 local,origin,x,y,z,tint;
uniform bool sphere;
#ifdef ACOORD_DEPTH_FOG
in vec2 depthFog;
out float fogWeight;
#endif
uniform vec3 scale;
out vec3 n,col;
out vec3 viewPosition;
void main(){
    mat3 basis=mat3(x,y,z);
    vec3 p=origin+basis*local;
    n=basis*(sphere?local:vec3(local.xy,0.));
    col=tint;
#ifdef ACOORD_DEPTH_FOG
    fogWeight=sphere ? depthFog.x : mix(depthFog.x,depthFog.y,local.z);
#endif
    viewPosition=p;
#ifdef ACOORD_CAMERA
    gl_Position=projectPoint(p,scale);
#else
    gl_Position=vec4(p*scale,1.);
#endif
}
