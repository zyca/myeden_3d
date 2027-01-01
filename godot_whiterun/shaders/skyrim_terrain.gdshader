shader_type spatial;
render_mode diffuse_burley, specular_schlick_ggx;

// Skyrim Whiterun Hold Triplanar Landscape Shader:
// Smoothly blends golden-olive Whiterun tundra grass, dry-earth patches, steep dark Nordic
// granite cliff rock, and high-elevation wind-swept alpine snow peaks with macro anti-tiling!

uniform sampler2D grass_diff : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D grass_nor : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D grass_rough : filter_linear_mipmap, repeat_enable;

uniform sampler2D cliff_diff : source_color, filter_linear_mipmap, repeat_enable;
uniform sampler2D cliff_nor : hint_normal, filter_linear_mipmap, repeat_enable;
uniform sampler2D cliff_rough : filter_linear_mipmap, repeat_enable;

uniform float grass_scale = 0.14;
uniform float cliff_scale = 0.12;
uniform float snow_height = 20.5;
uniform float snow_fade = 5.5;

varying vec3 v_world_pos;
varying vec3 v_world_norm;

float hash21(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}

float vnoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	float a = hash21(i);
	float b = hash21(i + vec2(1.0, 0.0));
	float c = hash21(i + vec2(0.0, 1.0));
	float d = hash21(i + vec2(1.0, 1.0));
	return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec3 sample_triplanar(sampler2D tex, vec3 wp, vec3 wn, float sc) {
	vec3 w = pow(abs(wn), vec3(4.0));
	w /= max(0.0001, w.x + w.y + w.z);
	vec3 tx = texture(tex, wp.zy * sc).rgb;
	vec3 ty = texture(tex, wp.xz * sc).rgb;
	vec3 tz = texture(tex, wp.xy * sc).rgb;
	return tx * w.x + ty * w.y + tz * w.z;
}

void vertex() {
	v_world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	v_world_norm = normalize((MODEL_MATRIX * vec4(NORMAL, 0.0)).xyz);
}

void fragment() {
	vec3 wp = v_world_pos;
	vec3 wn = normalize(v_world_norm);

	// Macro anti-tiling variation (golden-wheat Whiterun steppe vs mossy olive meadow!)
	float macro1 = vnoise(wp.xz * 0.045);
	float macro2 = vnoise(wp.xz * 0.13 + vec2(17.3, 9.1));
	float macro = macro1 * 0.65 + macro2 * 0.35;

	vec3 g_col = sample_triplanar(grass_diff, wp, wn, grass_scale);
	vec3 g_nor = sample_triplanar(grass_nor, wp, wn, grass_scale);
	float g_rgh = sample_triplanar(grass_rough, wp, wn, grass_scale).r;

	// Authentic Skyrim Whiterun Hold golden-olive tundra grading!
	vec3 dry_tundra = g_col * vec3(1.02, 0.88, 0.56);
	vec3 mossy_grass = g_col * vec3(0.68, 0.78, 0.52);
	vec3 tundra = mix(mossy_grass, dry_tundra, smoothstep(0.32, 0.74, macro));

	vec3 c_col = sample_triplanar(cliff_diff, wp, wn, cliff_scale) * vec3(0.68, 0.68, 0.70);
	vec3 c_nor = sample_triplanar(cliff_nor, wp, wn, cliff_scale);
	float c_rgh = sample_triplanar(cliff_rough, wp, wn, cliff_scale).r;

	// Steep slopes & rocky ridges automatically become dark Nordic granite cliffs!
	float rock_w = smoothstep(0.84, 0.60, wn.y);
	// Higher altitudes naturally grow rockier even on gentler slopes
	rock_w = clamp(rock_w + smoothstep(13.0, 24.0, wp.y) * 0.42, 0.0, 1.0);

	vec3 base_col = mix(tundra, c_col, rock_w);
	vec3 base_nor = mix(g_nor, c_nor, rock_w);
	float base_rgh = mix(clamp(g_rgh * 1.08, 0.78, 0.98), clamp(c_rgh * 1.02, 0.76, 0.96), rock_w);

	// Natural wind-swept Nordic alpine snow (keeps rock grain & avoids blinding white bloom!)
	float snow_h = smoothstep(snow_height - snow_fade, snow_height + snow_fade, wp.y + (macro - 0.5) * 4.5);
	float snow_slope = smoothstep(0.56, 0.84, wn.y);
	float snow_w = clamp(snow_h * snow_slope, 0.0, 0.88);
	vec3 snow_col = vec3(0.68, 0.72, 0.78) * (0.90 + 0.14 * macro2);

	ALBEDO = mix(base_col, snow_col, snow_w);
	NORMAL_MAP = mix(base_nor, vec3(0.5, 0.5, 1.0), snow_w * 0.35);
	NORMAL_MAP_DEPTH = 0.90;
	ROUGHNESS = mix(base_rgh, 0.84, snow_w);
	METALLIC = 0.0;
}
