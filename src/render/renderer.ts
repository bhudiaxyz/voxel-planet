/**
 * Renderer factory — creates the WebGLRenderer and sizes it for the GPU tier.
 *
 * Purpose
 *   One place that configures the WebGLRenderer (context flags, tone mapping, shadow type) and
 *   decides the drawing-buffer resolution, so every tier and the dynamic-resolution governor
 *   agree on pixel ratio.
 *
 * Operations
 *   - Context: antialias off (AA is a post pass at the end of the composer chain), high-
 *     performance, no stencil, opaque, preserveDrawingBuffer only with `?capture=1`.
 *   - Colour: sRGB output, ACES filmic tone mapping at GRADE.exposure (the Grade pass repeats
 *     ACES itself; see postfx.ts). Clear colour starts near-black to avoid a haze-coloured flash.
 *   - Shadows: enabled, VSMShadowMap. shadowMap.autoUpdate is true only on high/mobile-high/mid;
 *     on low and very-low it is false and DayNight.update() sets needsUpdate when needed.
 *   - Pixel ratio = min(devicePixelRatio, tier dprCap, sqrt(maxMegapixels * 1e6 / pixels)),
 *     floored at 1, times renderScale (default 1). The pixel budget keeps HiDPI laptops and big
 *     iPads from allocating ~8 MP of half-float post targets.
 *   - Attached to the returned renderer: renderProfile (the tier), resizeTo(w, h) (re-picks the
 *     pixel ratio and sets the size) and setRenderScale(s) (the dynamic-resolution factor).
 *     setRenderScale only stores the factor; the caller must follow with resizeTo and resize the
 *     post chain.
 *
 * Usage
 *   main.ts: renderer = createRenderer(container, tier); on window resize call
 *   renderer.resizeTo(w, h); the frame-time governor (govern()) calls setRenderScale(scale)
 *   then resizeTo(w, h) and post.setSize(w, h). createPostFX reads renderer.getPixelRatio().
 *
 * See also: render/gpu-tier.ts (dprCap, maxMegapixels), render/postfx.ts, render/day-night.ts;
 * CONTRIBUTING.md "12. GPU tiering".
 */
import * as THREE from 'three';
import { GRADE } from '../core/palette';
import type { GpuTier } from './gpu-tier';
import { TIER_SETTINGS } from './gpu-tier';

export function createRenderer(container: any, tier: GpuTier = 'high') {
    const captureMode = new URLSearchParams(location.search).get('capture') === '1';
    const dprCap = TIER_SETTINGS[tier].dprCap;

    // Cap by both DPR and a pixel budget: a HiDPI laptop or a large iPad at the
    // tier's DPR cap meant ~8 MP of HalfFloat post targets on high.
    const maxPx = TIER_SETTINGS[tier].maxMegapixels * 1e6;
    /** Dynamic-resolution factor (main.ts governor), 1 = the tier's full resolution. */
    let renderScale = 1;
    const choosePixelRatio = (w?: number, h?: number) => {
        const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
        const px = Math.max(1, (w || window.innerWidth) * (h || window.innerHeight));
        return Math.max(1, Math.min(dpr, Math.sqrt(maxPx / px))) * renderScale;
    };

    const renderer = new THREE.WebGLRenderer({
        // The scene is rendered through EffectComposer and receives post-process AA at the
        // end of that chain. Asking the browser for another multisampled default
        // framebuffer only duplicates work without touching the composed image.
        antialias: false,
        powerPreference: 'high-performance',
        stencil: false,
        alpha: false,
        // Retaining every presented frame costs bandwidth on some drivers and is
        // unnecessary in gameplay. The deterministic capture tool opts in via
        // `?capture=1` when it needs canvas.toDataURL().
        preserveDrawingBuffer: captureMode,
    });
    renderer.setPixelRatio(choosePixelRatio(container.clientWidth, container.clientHeight));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = GRADE.exposure;

    renderer.shadowMap.enabled = true;
    // VSM gives the large pastel cast shadows a stable, separably-filtered
    // penumbra. The former five-sample rotated PCF kernel was responsible for
    // the visible grain/crawling in broad tree shadows.
    renderer.shadowMap.type = THREE.VSMShadowMap;
    // low + very-low: shadow map re-render every frame is expensive on constrained
    // hardware; DayNight.update() sets needsUpdate once per frame so cadence is identical.
    renderer.shadowMap.autoUpdate = tier !== 'very-low' && tier !== 'low';

    // Palette colours are stored linear. getHex() encodes back to sRGB, which is
    // what setClearColor expects; the previous convertLinearToSRGB() *before*
    // getHex() applied the transfer twice and cleared to a near-white.
    // Start dark so the canvas doesn't flash sky-haze colour before the first frame renders.
    renderer.setClearColor(0x07070a, 1);
    renderer.domElement.style.background = '#07070a';
    container.appendChild(renderer.domElement);

    (renderer as any).renderProfile = tier;
    (renderer as any).resizeTo = (width: any, height: any) => {
        renderer.setPixelRatio(choosePixelRatio(width, height));
        renderer.setSize(width, height);
    };
    /** Set the dynamic-resolution factor; the caller then resizes the post chain. */
    (renderer as any).setRenderScale = (s: number) => {
        renderScale = s;
    };
    return renderer;
}
