uniform vec3 keyLight;
uniform float strength;
uniform sampler2D atoms;

// Approximate projected solid angle of visible atom spheres at this fragment.
// The normal test rejects the current sphere. Saturation limits overlapping caps.
float blocked(vec3 N){
    if(strength <= 0.) return 0.;
    float sum = 0.;
    for(int i=0; i<textureSize(atoms,0).x; ++i){
        vec4 atom = texelFetch(atoms, ivec2(i,0), 0);
        vec3 d = atom.xyz - viewPosition;
        float inv = inversesqrt(max(dot(d,d), 1e-8));
        float r = min(atom.w * inv, 1.);
        float cosine = dot(N,d)*inv;
        // Smooth the transition where the sphere straddles the horizon.
        float cap = max(cosine, 0.) + .25 * r * pow(max(1.-abs(cosine)/max(r,1e-6),0.),2.);
        sum += cap * r*r * smoothstep(.06,.32,r);
    }
    return strength * (1.-exp(-1.6*sum));
}

vec3 illuminate(vec3 N, vec3 H){
    vec3 L = normalize(keyLight);
    vec3 halfDir = normalize(L + H);
    float diffuseLight = .84*max(dot(N,L),0.) + .16*max(N.z,0.);
    float spec = gloss * pow(max(dot(N,halfDir),0.), shininess);
    return col*(ambient*(1.-blocked(N)) + diffuse*diffuseLight) + spec;
}
