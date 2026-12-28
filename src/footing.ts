import * as THREE from 'three';

/**
 * Goldener Standkreis unter dem Ritter: Im dichtesten Gewühl findet man sich
 * sofort wieder, und die Kerbe zeigt, wohin man schlägt.
 */
/** Farbe des eigenen Kreises, solange man allein spielt */
export const OWN_COLOR = '#ffcf6e';

export class PlayerFooting {
  private mesh: THREE.Mesh;
  private canvas = document.createElement('canvas');
  private tex: THREE.CanvasTexture;
  private color = '';

  /** Farbe des Kreises (im Koop hat jeder seine eigene) */
  tint(color: string): void {
    if (color === this.color) return;
    this.color = color;
    const S = 256;
    const cv = this.canvas;
    cv.width = cv.height = S;
    const g = cv.getContext('2d')!;
    const c = S / 2;

    const shade = g.createRadialGradient(c, c, 0, c, c, c);
    shade.addColorStop(0, 'rgba(4,6,18,0.6)');
    shade.addColorStop(0.34, 'rgba(4,6,18,0.3)');
    shade.addColorStop(0.6, 'rgba(4,6,18,0)');
    g.fillStyle = shade;
    g.fillRect(0, 0, S, S);

    const ring = (from: number, to: number, width: number, color: string, blur: number) => {
      g.save();
      g.strokeStyle = color;
      g.lineWidth = width;
      g.lineCap = 'round';
      g.shadowColor = color;
      g.shadowBlur = blur;
      g.beginPath();
      g.arc(c, c, 96, from, to);
      g.stroke();
      g.restore();
    };
    // Lücke vorne für die Blickrichtung
    ring(-Math.PI / 2 + 0.34, Math.PI * 1.5 - 0.34, 7, `${color}f2`, 14);
    g.fillStyle = `color-mix(in srgb, ${color}, white 35%)`;
    g.shadowColor = color;
    g.shadowBlur = 12;
    g.beginPath();
    g.moveTo(c, 6);
    g.lineTo(c + 20, 34);
    g.lineTo(c, 27);
    g.lineTo(c - 20, 34);
    g.closePath();
    g.fill();
    this.tex.needsUpdate = true;
  }

  constructor(scene: THREE.Scene, color = OWN_COLOR) {
    const tex = (this.tex = new THREE.CanvasTexture(this.canvas));
    this.tint(color);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const geo = new THREE.PlaneGeometry(2.3, 2.3);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -5,
        polygonOffsetUnits: -5,
      }),
    );
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  update(x: number, ground: number, z: number, yaw: number, visible: boolean): void {
    this.mesh.visible = visible;
    this.mesh.position.set(x, ground + 0.06, z);
    this.mesh.rotation.y = yaw;
  }
}
