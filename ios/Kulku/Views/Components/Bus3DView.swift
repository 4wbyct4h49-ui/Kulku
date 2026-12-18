import SwiftUI
import SceneKit
import UIKit

/// A real-time rendered 3D bus in the line's colour, floating over a holographic ring.
/// Built from code (no asset files), so every line gets its own colour and destination sign.
struct Bus3DView: UIViewRepresentable {
    let line: String
    let destination: String
    let color: UIColor

    final class Coordinator { var key = "" }
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> SCNView {
        let view = SCNView(frame: .zero)
        view.backgroundColor = .clear
        view.antialiasingMode = .multisampling4X
        view.preferredFramesPerSecond = 60
        view.allowsCameraControl = false
        view.isUserInteractionEnabled = false
        view.rendersContinuously = true
        context.coordinator.key = line + destination
        view.scene = BusScene.make(line: line, destination: destination, color: color)
        view.isPlaying = true
        return view
    }

    func updateUIView(_ view: SCNView, context: Context) {
        let key = line + destination
        if context.coordinator.key != key {
            context.coordinator.key = key
            view.scene = BusScene.make(line: line, destination: destination, color: color)
        }
    }
}

enum BusScene {
    static func make(line: String, destination: String, color: UIColor) -> SCNScene {
        let scene = SCNScene()
        scene.background.contents = UIColor.clear
        scene.lightingEnvironment.contents = environmentImage()
        scene.lightingEnvironment.intensity = 1.4

        let stage = SCNNode()
        scene.rootNode.addChildNode(stage)

        let bus = makeBus(line: line, destination: destination, color: color)
        stage.addChildNode(bus)
        bus.runAction(.repeatForever(.rotateBy(x: 0, y: .pi * 2, z: 0, duration: 18)))

        // Gentle hover.
        let up = SCNAction.moveBy(x: 0, y: 0.18, z: 0, duration: 2.2)
        up.timingMode = .easeInEaseOut
        let down = up.reversed()
        bus.runAction(.repeatForever(.sequence([up, down])))

        // Soft contact shadow.
        let shadowPlane = SCNPlane(width: 15, height: 15)
        let sm = SCNMaterial()
        sm.diffuse.contents = radialShadow()
        sm.lightingModel = .constant
        sm.writesToDepthBuffer = false
        sm.isDoubleSided = true
        shadowPlane.firstMaterial = sm
        let shadow = SCNNode(geometry: shadowPlane)
        shadow.eulerAngles.x = -.pi / 2
        shadow.position.y = 0.01
        stage.addChildNode(shadow)

        // Holographic rings.
        for (radius, alpha) in [(7.4, 0.9), (8.2, 0.35)] as [(CGFloat, CGFloat)] {
            let ring = SCNTorus(ringRadius: radius, pipeRadius: 0.035)
            let rm = SCNMaterial()
            rm.lightingModel = .constant
            rm.diffuse.contents = color.vivid.withAlphaComponent(alpha)
            rm.emission.contents = color.vivid.withAlphaComponent(alpha)
            ring.firstMaterial = rm
            let node = SCNNode(geometry: ring)
            node.position.y = 0.02
            stage.addChildNode(node)
        }

        // Lights.
        let key = SCNNode()
        key.light = SCNLight()
        key.light?.type = .directional
        key.light?.intensity = 1100
        key.eulerAngles = SCNVector3(-0.85, 0.7, 0)
        scene.rootNode.addChildNode(key)

        let rim = SCNNode()
        rim.light = SCNLight()
        rim.light?.type = .directional
        rim.light?.intensity = 700
        rim.light?.color = UIColor(red: 0.45, green: 0.75, blue: 1.0, alpha: 1)
        rim.eulerAngles = SCNVector3(-0.4, .pi + 0.6, 0)
        scene.rootNode.addChildNode(rim)

        let ambient = SCNNode()
        ambient.light = SCNLight()
        ambient.light?.type = .ambient
        ambient.light?.intensity = 180
        scene.rootNode.addChildNode(ambient)

        // Camera.
        let cam = SCNNode()
        cam.camera = SCNCamera()
        cam.camera?.fieldOfView = 30
        cam.camera?.zNear = 0.5
        cam.camera?.zFar = 200
        cam.position = SCNVector3(14.5, 7.2, 14.5)
        cam.look(at: SCNVector3(0, 1.5, 0))
        scene.rootNode.addChildNode(cam)

        return scene
    }

    // MARK: The bus (metres: length along x, width along z)

    private static func makeBus(line: String, destination: String, color: UIColor) -> SCNNode {
        let bus = SCNNode()
        let L: CGFloat = 12, W: CGFloat = 2.55, clearance: CGFloat = 0.38, bodyH: CGFloat = 2.6
        let bodyY = Float(clearance + bodyH / 2)

        let paint = pbr(color, metal: 0.35, rough: 0.22)
        paint.clearCoat.contents = 1.0
        paint.clearCoatRoughness.contents = 0.05

        let glass = pbr(UIColor(white: 0.03, alpha: 1), metal: 0.9, rough: 0.06)
        let rubber = pbr(UIColor(white: 0.05, alpha: 1), metal: 0, rough: 0.85)
        let steel = pbr(UIColor(white: 0.75, alpha: 1), metal: 1, rough: 0.25)
        let roofGrey = pbr(UIColor(white: 0.82, alpha: 1), metal: 0.2, rough: 0.4)

        // Body
        let body = SCNNode(geometry: box(L, bodyH, W, chamfer: 0.34, paint))
        body.position = SCNVector3(0, bodyY, 0)
        bus.addChildNode(body)

        // Lower skirt, slightly darker
        let skirt = SCNNode(geometry: box(L - 0.2, 0.55, W + 0.02, chamfer: 0.18,
                                          pbr(color.adjusted(brightness: 0.45), metal: 0.3, rough: 0.35)))
        skirt.position = SCNVector3(0, Float(clearance + 0.3), 0)
        bus.addChildNode(skirt)

        // Window band along both sides
        let band = SCNNode(geometry: box(L - 1.1, 1.15, W + 0.03, chamfer: 0.14, glass))
        band.position = SCNVector3(-0.25, Float(clearance) + 1.78, 0)
        bus.addChildNode(band)

        // Windscreen
        let windscreen = SCNNode(geometry: box(0.06, 1.75, W - 0.32, chamfer: 0.03, glass))
        windscreen.position = SCNVector3(Float(L / 2) + 0.01, Float(clearance) + 1.62, 0)
        bus.addChildNode(windscreen)

        // Rear window
        let rear = SCNNode(geometry: box(0.06, 0.9, W - 0.6, chamfer: 0.03, glass))
        rear.position = SCNVector3(-Float(L / 2) - 0.01, Float(clearance) + 1.9, 0)
        bus.addChildNode(rear)

        // Doors on the kerb side
        for x in [Float(L / 2) - 1.25, -0.6, -3.4] {
            let door = SCNNode(geometry: box(1.15, 2.15, 0.05, chamfer: 0.04, glass))
            door.position = SCNVector3(x, Float(clearance) + 1.12, Float(W / 2) + 0.02)
            bus.addChildNode(door)
        }

        // Accent light strip below the windows
        let accent = SCNMaterial()
        accent.lightingModel = .constant
        accent.diffuse.contents = UIColor.white
        accent.emission.contents = UIColor(red: 0.55, green: 0.92, blue: 1, alpha: 1)
        let strip = SCNNode(geometry: box(L - 0.7, 0.05, W + 0.05, chamfer: 0.02, accent))
        strip.position = SCNVector3(0, Float(clearance) + 1.16, 0)
        bus.addChildNode(strip)

        // Roof units
        let ac = SCNNode(geometry: box(3.2, 0.32, 1.9, chamfer: 0.14, roofGrey))
        ac.position = SCNVector3(-1.4, Float(clearance + bodyH) + 0.14, 0)
        bus.addChildNode(ac)
        let battery = SCNNode(geometry: box(2.0, 0.22, 1.7, chamfer: 0.1, roofGrey))
        battery.position = SCNVector3(2.6, Float(clearance + bodyH) + 0.09, 0)
        bus.addChildNode(battery)

        // Destination signs (front and side)
        let sign = signImage(line: line, destination: destination)
        let signMat = SCNMaterial()
        signMat.lightingModel = .constant
        signMat.diffuse.contents = sign
        signMat.emission.contents = sign

        let front = SCNNode(geometry: SCNPlane(width: W - 0.45, height: 0.34))
        front.geometry?.firstMaterial = signMat
        front.position = SCNVector3(Float(L / 2) + 0.05, Float(clearance + bodyH) - 0.28, 0)
        front.eulerAngles.y = .pi / 2
        bus.addChildNode(front)

        let side = SCNNode(geometry: SCNPlane(width: 1.9, height: 0.26))
        side.geometry?.firstMaterial = signMat
        side.position = SCNVector3(Float(L / 2) - 2.9, Float(clearance) + 2.15, Float(W / 2) + 0.04)
        bus.addChildNode(side)

        // Head and tail lights
        let head = SCNMaterial()
        head.lightingModel = .constant
        head.diffuse.contents = UIColor.white
        head.emission.contents = UIColor.white
        let tail = SCNMaterial()
        tail.lightingModel = .constant
        tail.diffuse.contents = UIColor(red: 1, green: 0.1, blue: 0.15, alpha: 1)
        tail.emission.contents = UIColor(red: 1, green: 0.1, blue: 0.15, alpha: 1)
        for z in [Float(W / 2) - 0.35, -Float(W / 2) + 0.35] {
            let h = SCNNode(geometry: box(0.05, 0.14, 0.42, chamfer: 0.02, head))
            h.position = SCNVector3(Float(L / 2) + 0.03, Float(clearance) + 0.55, z)
            bus.addChildNode(h)
            let t = SCNNode(geometry: box(0.05, 0.42, 0.16, chamfer: 0.02, tail))
            t.position = SCNVector3(-Float(L / 2) - 0.03, Float(clearance) + 0.75, z)
            bus.addChildNode(t)
        }

        // Wheels
        for x in [Float(L / 2) - 2.7, -Float(L / 2) + 3.1] {
            for z in [Float(W / 2) - 0.14, -Float(W / 2) + 0.14] {
                let tyre = SCNNode(geometry: SCNCylinder(radius: 0.5, height: 0.32))
                tyre.geometry?.firstMaterial = rubber
                tyre.eulerAngles.x = .pi / 2
                tyre.position = SCNVector3(x, 0.5, z)
                bus.addChildNode(tyre)

                let hub = SCNNode(geometry: SCNCylinder(radius: 0.28, height: 0.34))
                hub.geometry?.firstMaterial = steel
                hub.eulerAngles.x = .pi / 2
                hub.position = SCNVector3(x, 0.5, z)
                bus.addChildNode(hub)
            }
        }

        return bus
    }

    // MARK: Helpers

    private static func box(_ w: CGFloat, _ h: CGFloat, _ l: CGFloat, chamfer: CGFloat, _ m: SCNMaterial) -> SCNBox {
        let b = SCNBox(width: w, height: h, length: l, chamferRadius: chamfer)
        b.chamferSegmentCount = 6
        b.firstMaterial = m
        return b
    }

    private static func pbr(_ c: UIColor, metal: CGFloat, rough: CGFloat) -> SCNMaterial {
        let m = SCNMaterial()
        m.lightingModel = .physicallyBased
        m.diffuse.contents = c
        m.metalness.contents = NSNumber(value: Double(metal))
        m.roughness.contents = NSNumber(value: Double(rough))
        return m
    }

    private static func signImage(line: String, destination: String) -> UIImage {
        let size = CGSize(width: 768, height: 96)
        return UIGraphicsImageRenderer(size: size).image { ctx in
            UIColor(white: 0.02, alpha: 1).setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            let amber = UIColor(red: 1.0, green: 0.72, blue: 0.18, alpha: 1)
            let lineAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.monospacedSystemFont(ofSize: 66, weight: .heavy),
                .foregroundColor: amber
            ]
            let destAttrs: [NSAttributedString.Key: Any] = [
                .font: UIFont.monospacedSystemFont(ofSize: 54, weight: .bold),
                .foregroundColor: amber
            ]
            (line as NSString).draw(at: CGPoint(x: 22, y: 8), withAttributes: lineAttrs)
            (destination.uppercased() as NSString).draw(
                in: CGRect(x: 210, y: 16, width: size.width - 230, height: 70), withAttributes: destAttrs)
        }
    }

    private static func radialShadow() -> UIImage {
        let size = CGSize(width: 256, height: 256)
        return UIGraphicsImageRenderer(size: size).image { ctx in
            let colors = [UIColor.black.withAlphaComponent(0.55).cgColor, UIColor.black.withAlphaComponent(0).cgColor] as CFArray
            if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 1]) {
                ctx.cgContext.drawRadialGradient(g, startCenter: CGPoint(x: 128, y: 128), startRadius: 0,
                                                 endCenter: CGPoint(x: 128, y: 128), endRadius: 128, options: [])
            }
        }
    }

    /// A simple sky/ground gradient used for reflections on the paint and glass.
    private static func environmentImage() -> UIImage {
        let size = CGSize(width: 512, height: 256)
        return UIGraphicsImageRenderer(size: size).image { ctx in
            let colors = [
                UIColor(red: 0.75, green: 0.85, blue: 1.0, alpha: 1).cgColor,
                UIColor(red: 0.20, green: 0.28, blue: 0.42, alpha: 1).cgColor,
                UIColor(red: 0.03, green: 0.04, blue: 0.07, alpha: 1).cgColor
            ] as CFArray
            if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors, locations: [0, 0.48, 1]) {
                ctx.cgContext.drawLinearGradient(g, start: .zero, end: CGPoint(x: 0, y: size.height), options: [])
            }
        }
    }
}
