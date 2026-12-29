#ifdef ACOORD_CUSTOM
uniform float iso_ambient,iso_diffuse,iso_gloss;
#else
const float iso_ambient=.30,iso_diffuse=.70,iso_gloss=1.;
#endif
// Shared VESTA material. Normals are supplied in camera space.
vec3 surfaceColor(vec3 n, vec3 tint, bool back) {
    float a = abs(normalize(n).z);
#ifdef ACOORD_CAMERA
    if(inverseDistance>0.) {
        vec3 eye=normalize(vec3(0.,0.,1.)-viewPosition*inverseDistance);
        a=abs(dot(normalize(n),eye));
    }
#endif
    float light = back ? iso_ambient + iso_diffuse * pow(a, .65) : iso_ambient + iso_diffuse * a;
    float shine = back ? .009 + .47 * a : .017 + .235 * a * a;
    return mix(vec3(shine*iso_gloss), vec3(light), tint);
}
