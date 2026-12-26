import Metal

/// Draws the landscape on the graphics chip: the shaded ground first, then the
/// glowing lines. The colors and light match the shader in mac/public/landscape.js.
final class LandscapeRenderer {
    static let samples = 4 // smooths the edges
    static let colorFormat = MTLPixelFormat.bgra8Unorm
    static let depthFormat = MTLPixelFormat.depth32Float

    let device: MTLDevice
    private let queue: MTLCommandQueue
    private let pipeline: MTLRenderPipelineState
    private let writesDepth, readsDepth: MTLDepthStencilState
    // The phone may still be drawing one picture while the next is being written.
    private static let spares = 3
    private let free = DispatchSemaphore(value: spares)
    private var turn = 0
    private var across = 0
    private var surfaces: [MTLBuffer] = [], lines: [MTLBuffer] = []
    private var groundOrder: MTLBuffer?, lineOrder: MTLBuffer?

    private struct Look {
        var view: SIMD2<Float>
        var pixels: SIMD2<Float>
        var fade: SIMD2<Float>
        var bright, dawn, warm, sweep, isLine: Float
    }

    init?() {
        // Built from text when the app opens, so building it needs no extra Xcode download.
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(),
              let library = try? device.makeLibrary(source: Self.shader, options: nil) else { return nil }
        let plan = MTLRenderPipelineDescriptor()
        plan.vertexFunction = library.makeFunction(name: "place")
        plan.fragmentFunction = library.makeFunction(name: "shade")
        plan.rasterSampleCount = Self.samples
        plan.depthAttachmentPixelFormat = Self.depthFormat
        let color = plan.colorAttachments[0]!
        color.pixelFormat = Self.colorFormat
        color.isBlendingEnabled = true
        color.sourceRGBBlendFactor = .one
        color.sourceAlphaBlendFactor = .one
        color.destinationRGBBlendFactor = .oneMinusSourceAlpha
        color.destinationAlphaBlendFactor = .oneMinusSourceAlpha
        func depth(writes: Bool) -> MTLDepthStencilState? {
            let rules = MTLDepthStencilDescriptor()
            rules.depthCompareFunction = .lessEqual
            rules.isDepthWriteEnabled = writes
            return device.makeDepthStencilState(descriptor: rules)
        }
        guard let pipeline = try? device.makeRenderPipelineState(descriptor: plan),
              let writes = depth(writes: true), let reads = depth(writes: false) else { return nil }
        (self.device, self.queue, self.pipeline, writesDepth, readsDepth) = (device, queue, pipeline, writes, reads)
    }

    /// `finish` gets the picture's work before it's handed to the chip, to say where it should appear.
    func draw(_ landscape: Landscape, into pass: MTLRenderPassDescriptor, pixels: SIMD2<Float>, finish: (MTLCommandBuffer) -> Void) {
        let frame = landscape.frame
        guard landscape.across > 1, frame.width > 0 else { return }
        if landscape.across != across { setUp(landscape.across) }
        guard let groundOrder, let lineOrder, let work = queue.makeCommandBuffer() else { return }
        free.wait()
        turn = (turn + 1) % Self.spares
        landscape.build(
            surface: surfaces[turn].contents().assumingMemoryBound(to: Float.self),
            lines: lines[turn].contents().assumingMemoryBound(to: Float.self)
        )
        let ratio = pixels.y / frame.height
        var look = Look(
            view: [frame.width, frame.height],
            pixels: pixels,
            fade: [min(frame.end - 90, frame.feet + (frame.height - frame.feet) * 0.55) * ratio, frame.end * ratio],
            bright: landscape.bright, dawn: landscape.grown, warm: landscape.warm, sweep: landscape.sweep, isLine: 0
        )
        if let encoder = work.makeRenderCommandEncoder(descriptor: pass) {
            encoder.setRenderPipelineState(pipeline)
            for (vertices, order, depth, isLine) in [(surfaces[turn], groundOrder, writesDepth, Float(0)), (lines[turn], lineOrder, readsDepth, 1)] {
                look.isLine = isLine
                encoder.setDepthStencilState(depth)
                encoder.setVertexBuffer(vertices, offset: 0, index: 0)
                encoder.setVertexBytes(&look, length: MemoryLayout<Look>.stride, index: 1)
                encoder.setFragmentBytes(&look, length: MemoryLayout<Look>.stride, index: 1)
                encoder.drawIndexedPrimitives(
                    type: .triangle, indexCount: order.length / 2, indexType: .uint16, indexBuffer: order, indexBufferOffset: 0
                )
            }
            encoder.endEncoding()
        }
        finish(work)
        work.addCompletedHandler { [free] _ in free.signal() }
        work.commit()
    }

    private func setUp(_ points: Int) {
        // Nothing may still be using the old ones.
        for _ in 0..<Self.spares { free.wait() }
        defer { for _ in 0..<Self.spares { free.signal() } }
        across = points
        let size = Landscape.rows * points * Landscape.floats * MemoryLayout<Float>.stride
        surfaces = (0..<Self.spares).compactMap { _ in device.makeBuffer(length: size) }
        lines = (0..<Self.spares).compactMap { _ in device.makeBuffer(length: size * 2) }
        // Far to near, so the distance shows through the haze.
        var ground: [UInt16] = [], strokes: [UInt16] = []
        for r in (0..<Landscape.rows).reversed() {
            for i in 0..<points - 1 {
                let a = r * points + i
                if r > 0 { ground += [a, a + 1, a - points, a + 1, a + 1 - points, a - points].map(UInt16.init) }
                strokes += [a * 2, a * 2 + 1, a * 2 + 2, a * 2 + 1, a * 2 + 3, a * 2 + 2].map(UInt16.init)
            }
        }
        groundOrder = device.makeBuffer(bytes: ground, length: ground.count * 2)
        lineOrder = device.makeBuffer(bytes: strokes, length: strokes.count * 2)
    }

    private static let shader = """
    #include <metal_stdlib>
    using namespace metal;

    struct Look { float2 view; float2 pixels; float2 fade; float bright; float dawn; float warm; float sweep; float isLine; };
    struct Corner { packed_float3 place; packed_float4 look; };
    struct Point { float4 position [[position]]; float4 v; float far; };

    vertex Point place(uint id [[vertex_id]], const device Corner *corners [[buffer(0)]], constant Look &u [[buffer(1)]]) {
      Corner c = corners[id];
      Point out;
      out.position = float4(c.place.x / u.view.x * 2.0 - 1.0, 1.0 - c.place.y / u.view.y * 2.0, c.place.z, 1.0);
      out.v = float4(c.look);
      out.far = c.place.z;
      return out;
    }

    static float grain(float2 p) { return fract(sin(dot(floor(p), float2(12.9898, 78.233))) * 43758.5453); }

    fragment float4 shade(Point in [[stage_in]], constant Look &u [[buffer(1)]]) {
      float4 v = in.v; // height, heat, slope (or for lines, how much to thin out), side of the line
      float away = in.far;
      float front = smoothstep(u.fade.x, u.fade.y, in.position.y);
      // Written out, because the built-in one doesn't promise to run backwards.
      float haze = 1.0 - smoothstep(u.isLine < 0.5 ? 0.94 : 0.8, 1.0, away);
      float speck = grain(in.position.xy) - 0.5;
      float3 night = float3(0.020, 0.027, 0.070);
      float3 blue = float3(0.115, 0.270, 1.000);
      float3 ice = float3(0.800, 0.865, 1.000);
      float3 ember = float3(1.000, 0.330, 0.170);
      // The band leaves a short trail behind it.
      float past = u.sweep - away;
      float band = past > 0.0 ? exp(-past * 9.0) : exp(-past * past * 900.0);
      float heat = clamp(v.y + band * 0.8, 0.0, 1.0);
      // Light from the horizon hangs in the air, so distance turns to glow.
      float aside = abs(in.position.x / u.pixels.x * 2.0 - 1.0);
      float air = 0.78 * smoothstep(0.4, 1.0, away) * (1.0 - 0.45 * aside);
      float3 glow = mix(float3(0.110, 0.200, 0.720), float3(0.860, 0.300, 0.230), u.warm);
      if (u.isLine < 0.5) {
        float crest = smoothstep(0.5, 1.02, v.x + speck * 0.16);
        float lit = clamp(0.5 + v.z * 1.4, 0.0, 1.0) * smoothstep(0.0, 0.12, away);
        float3 color = night + blue * (0.05 + 0.30 * v.x) * lit * u.bright * (0.35 + 0.65 * away);
        color += ember * (0.16 * heat + 0.32 * crest * u.dawn * lit);
        color += speck * 0.035 * (0.4 + lit);
        color = mix(color, glow * 0.62, air);
        color = mix(color, night, front);
        return float4(color, 1.0) * haze;
      }
      float crest = smoothstep(0.5, 1.02, v.x);
      float3 color = mix(blue, ice, smoothstep(0.16, 0.62, v.x) * 0.85);
      color = mix(color, ember, crest * u.dawn);
      color = mix(color, mix(ice, ember, smoothstep(0.25, 0.75, heat)), smoothstep(0.04, 0.4, heat));
      color = mix(color, glow * 1.35, air * 0.8);
      // A crisp core inside a soft halo.
      float off = abs(v.w);
      float edge = (1.0 - smoothstep(0.17, 0.33, off)) + (0.16 + 0.34 * heat) * (1.0 - off) * (1.0 - off) * u.bright;
      float shown = mix(0.95, 0.55, smoothstep(0.1, 0.9, away)) * (1.0 - v.z * smoothstep(0.42, 0.7, away)) * mix(0.62, 1.0, u.bright) + heat * 0.5;
      shown *= smoothstep(0.0, 0.035, away); // the nearest ones slip away underfoot
      float a = clamp(clamp(shown, 0.0, 1.0) * edge, 0.0, 1.0) * haze * (1.0 - front);
      return float4(color * a, a);
    }
    """
}
