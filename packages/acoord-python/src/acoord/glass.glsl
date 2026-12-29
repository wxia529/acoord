uniform vec3 iso_direction;
uniform float iso_whitening,iso_ambient,iso_diffuse,iso_gloss,iso_shine,iso_rim;
// M5e, camera-space normals. Use the same lighting on both sides.
vec3 surfaceColor(vec3 n, vec3 tint, bool back) {
    vec3 N = normalize(n);
    vec3 eye = normalize(vec3(0.,0.,1.) - viewPosition*inverseDistance);
    if (dot(N,eye) < 0.) N = -N;
    float facing = clamp(dot(N,eye),0.,1.);
    vec3 L = normalize(iso_direction);
    float d = max(dot(N,L), 0.);
    float h = max(dot(N,normalize(L+eye)),0.);
    float rim = 1.-facing;
    vec3 base = mix(tint,vec3(1.),iso_whitening*facing)*(iso_ambient+iso_diffuse*d);
    return mix(base, vec3(1.), iso_gloss*pow(h,16.)+iso_shine*pow(h,70.)+iso_rim*pow(rim,5.));
}
