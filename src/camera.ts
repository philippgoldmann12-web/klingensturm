import * as THREE from 'three';

/**
 * Kamera-Wucht: Trauma-basiertes Wackeln (Rauschen statt Zufallszittern),
 * gerichtete Stöße als gedämpfte Feder und FOV-Punch.
 */
export class CameraRig {
  private trauma = 0;
  private t = 0;
  private kickPos = new THREE.Vector3();
  private kickVel = new THREE.Vector3();
  private roll = 0;
  private rollVel = 0;
  private fov = 0;
  private fovVel = 0;
  /** 1 = volles Wackeln, kleiner = reduziert (Einstellung im Pausemenü) */
  strength = 1;

  addTrauma(a: number): void {
    // viele kleine Treffer stapeln sich nicht ins Unendliche
    this.trauma = Math.min(1, Math.max(this.trauma + a * 0.45, a));
  }

  /** Stoß in Weltrichtung (z. B. in Schlagrichtung). */
  kick(dx: number, dy: number, dz: number, power: number): void {
    this.kickVel.x += dx * power;
    this.kickVel.y += dy * power;
    this.kickVel.z += dz * power;
  }

  rollKick(r: number): void {
    this.rollVel += r;
  }

  /** Kurzer Zoom-Stoß: negativ = heran, positiv = weiter (Geschwindigkeit). */
  punch(deg: number): void {
    this.fovVel += deg * 17;
  }

  reset(): void {
    this.trauma = 0;
    this.kickPos.set(0, 0, 0);
    this.kickVel.set(0, 0, 0);
    this.roll = this.rollVel = this.fov = this.fovVel = 0;
  }

  update(dt: number): void {
    this.t += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    // in kleinen Schritten integrieren, damit die Federn stabil bleiben
    let left = dt;
    while (left > 0) {
      const h = Math.min(left, 1 / 120);
      left -= h;
      this.kickVel.x += (-190 * this.kickPos.x - 19 * this.kickVel.x) * h;
      this.kickVel.y += (-190 * this.kickPos.y - 19 * this.kickVel.y) * h;
      this.kickVel.z += (-190 * this.kickPos.z - 19 * this.kickVel.z) * h;
      this.kickPos.addScaledVector(this.kickVel, h);
      this.rollVel += (-160 * this.roll - 16 * this.rollVel) * h;
      this.roll += this.rollVel * h;
      this.fovVel += (-170 * this.fov - 20 * this.fovVel) * h;
      this.fov += this.fovVel * h;
    }
  }

  /** Auf die fertig positionierte Kamera (nach lookAt) anwenden. */
  apply(camera: THREE.PerspectiveCamera, baseFov: number): void {
    const s = this.trauma * this.trauma * this.strength;
    const t = this.t;
    const n1 = Math.sin(t * 41.3) * 0.6 + Math.sin(t * 23.7 + 1.7) * 0.4;
    const n2 = Math.sin(t * 37.1 + 4.2) * 0.6 + Math.sin(t * 19.3 + 0.3) * 0.4;
    const n3 = Math.sin(t * 29.9 + 2.1) * 0.6 + Math.sin(t * 47.7 + 5.1) * 0.4;
    camera.position.addScaledVector(this.kickPos, this.strength);
    camera.position.x += n3 * s * 0.12;
    camera.position.y += n1 * s * 0.1;
    camera.rotateX(n1 * s * 0.038);
    camera.rotateY(n2 * s * 0.038);
    camera.rotateZ(n3 * s * 0.05 + this.roll * this.strength);
    const fov = baseFov + this.fov * this.strength;
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }
}
