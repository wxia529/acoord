in vec3 n,col,viewPosition;
uniform float gloss,fog_rate,fog_start,ambient,diffuse,shininess;
uniform float inverseSpan,curvature;
out vec4 frag;
void main(){
    vec3 N=normalize(n);
    // A finite viewing distance moves highlights towards the optical axis.
    // Keep the original fixed half-vector for embedded legacy materials.
    vec2 tilt=curvature>0. ? -viewPosition.xy*curvature : vec2(.020,-.016);
    vec3 H=normalize(vec3(tilt,1.));
    vec3 c=col*(ambient+diffuse*max(N.z,0.))+gloss*pow(max(dot(N,H),0.),shininess);
    float fog=clamp(fog_rate*(fog_start-viewPosition.z*inverseSpan),0.,1.);
    frag=vec4(gloss<0.?col:mix(min(c,vec3(1.)),vec3(1.),fog),1.);
}
