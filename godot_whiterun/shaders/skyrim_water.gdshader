shader_type spatial;
render_mode blend_mix, depth_draw_opaque, cull_back, diffuse_burley, specular_schlick_ggx;

// Skyrim Nordic River & Stream Water Shader:
// Dual scrolling normal ripples, Fresnel sky reflection, crisp sparkling highlights!

uniform vec3 shallow_color : source_color = vec3(0.14, 0.30, 0.34);
uniform vec3 deep_color : source_color = vec3(0.05, 0.13, 0.19);
uniform vec3 sky_reflect_color : source_color = vec3(0.58, 0.70, 0.82);

varying vec3 v_wp;

float h21(vec2 p) {
	p = fract(p * vec2(234.34, 435.345));
	p += dot(p, p + 34.23);
	return fract(p.x * p.y);
}

float n2(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
	           mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}

float ripple_h(vec2 xz, float t) {
	float w1 = n2(xz * 1.45 + vec2(t * 0.55, t * 0.32));
	float w2 = n2(xz * 3.10 - vec2(t * 0.42, -t * 0.68));
	float w3 = n2(xz * 6.40 + vec2(-t * 0.75, t * 0.50));
	return w1 * 0.50 + w2 * 0.32 + w3 * 0.18;
}

void vertex() {
	v_wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	float t = TIME;
	float eps = 0.08;
	float hc = ripple_h(v_wp.xz, t);
	float hx = ripple_h(v_wp.xz + vec2(eps, 0.0), t);
	float hz = ripple_h(v_wp.xz + vec2(0.0, eps), t);

	vec3 n_rip = normalize(vec3((hc - hx) * 1.4, 1.0, (hc - hz) * 1.4));
	float fresnel = pow(1.0 - clamp(dot(normalize(VIEW), NORMAL), 0.0, 1.0), 3.2);

	vec3 water_col = mix(deep_color, shallow_color, clamp(hc * 1.15, 0.0, 1.0));
	ALBEDO = mix(water_col, sky_reflect_color, clamp(fresnel * 0.72, 0.08, 0.76));
	NORMAL_MAP = vec3(n_rip.x * 0.5 + 0.5, n_rip.z * 0.5 + 0.5, 0.92);
	NORMAL_MAP_DEPTH = 0.55;
	ROUGHNESS = 0.08 + 0.06 * (1.0 - fresnel);
	METALLIC = 0.14;
	SPECULAR = 0.85;
	ALPHA = 0.88;
}
