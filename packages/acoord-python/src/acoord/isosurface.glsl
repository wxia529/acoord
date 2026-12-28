// Shared VESTA material. Normals are supplied in camera space.
vec3 surfaceColor(vec3 n, vec3 tint, bool back) {
    float a = abs(normalize(n).z);
    float light = back ? .30 + .70 * pow(a, .65) : .30 + .70 * a;
    float shine = back ? .009 + .47 * a : .017 + .235 * a * a;
    return mix(vec3(shine), vec3(light), tint);
}
