(() => {
  const canvas = document.querySelector("[data-fold-canvas]");
  const landing = document.querySelector(".landing");
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const pointerQuery = window.matchMedia("(pointer: fine)");

  const clamp = (value, minimum, maximum) =>
    Math.min(maximum, Math.max(minimum, value));

  class FoldedLineScene {
    constructor(element, root) {
      this.canvas = element;
      this.root = root;
      this.context = element?.getContext("2d");
      this.width = 0;
      this.height = 0;
      this.dpr = 1;
      this.frame = 0;
      this.lastTime = 0;
      this.spin = 0.64;
      this.tiltX = 0;
      this.tiltY = 0;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      this.pointer = { x: 0, y: 0, active: false };
      this.projected = [];
      this.hoveredAction = null;
      this.focusedAction = null;
      this.resizeFrame = 0;
      this.speed = 0;
      this.age = 0; // seconds of animation shown so far

      this.model = [
        { x: -2.48, y: 0, z: 0 },
        { x: -2.04, y: -0.38, z: 0.48 },
        { x: -1.61, y: 0.54, z: 0.94 },
        { x: -1.14, y: -0.74, z: 0.36 },
        { x: -0.66, y: 0.82, z: -0.55 },
        { x: -0.16, y: -0.28, z: -1.12 },
        { x: 0.34, y: -0.86, z: -0.26 },
        { x: 0.84, y: 0.64, z: 0.73 },
        { x: 1.31, y: -0.17, z: 1.08 },
        { x: 1.77, y: 0.56, z: 0.33 },
        { x: 2.13, y: -0.29, z: -0.47 },
        { x: 2.48, y: 0, z: 0 }
      ];

      this.actions = {
        cv: {
          element: document.querySelector('[data-line-node="cv"]'),
          index: 0
        },
        travel: {
          element: document.querySelector('[data-line-node="travel"]'),
          index: 5
        },
        linkedin: {
          element: document.querySelector('[data-line-node="linkedin"]'),
          index: this.model.length - 1
        }
      };

      this.boundAnimate = this.animate.bind(this);
      this.boundResize = this.queueResize.bind(this);

      if (!this.context || !this.root) return;

      this.resize();
      this.bindEvents();
      this.render();
      this.start();
    }

    get activeAction() {
      return this.focusedAction ?? this.hoveredAction;
    }

    bindEvents() {
      if ("ResizeObserver" in window) {
        this.resizeObserver = new ResizeObserver(this.boundResize);
        this.resizeObserver.observe(this.root);
      } else {
        window.addEventListener("resize", this.boundResize, { passive: true });
      }

      if (pointerQuery.matches) {
        this.root.addEventListener(
          "pointermove",
          (event) => {
            if (motionQuery.matches) return;
            const bounds = this.root.getBoundingClientRect();
            this.pointer.x = event.clientX - bounds.left;
            this.pointer.y = event.clientY - bounds.top;
            this.pointer.active = true;
            this.targetTiltX = (0.5 - this.pointer.y / this.height) * 0.22;
            this.targetTiltY = (this.pointer.x / this.width - 0.5) * 0.28;
          },
          { passive: true }
        );

        this.root.addEventListener("pointerleave", () => {
          this.pointer.active = false;
          this.targetTiltX = 0;
          this.targetTiltY = 0;
        });
      }

      Object.values(this.actions).forEach(({ element, index }) => {
        if (!element) return;

        element.addEventListener("pointerenter", () => {
          this.hoveredAction = index;
          this.render();
        });

        element.addEventListener("pointerleave", () => {
          this.hoveredAction = null;
          this.render();
        });

        element.addEventListener("focus", () => {
          this.focusedAction = index;
          this.render();
        });

        element.addEventListener("blur", () => {
          this.focusedAction = null;
          this.render();
        });
      });

      document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
          this.stop();
        } else {
          this.lastTime = performance.now();
          this.start();
        }
      });

      motionQuery.addEventListener?.("change", () => {
        this.stop();
        this.pointer.active = false;
        this.targetTiltX = 0;
        this.targetTiltY = 0;
        this.tiltX = 0;
        this.tiltY = 0;
        this.render();
        this.start();
      });
    }

    queueResize() {
      if (this.resizeFrame) return;
      this.resizeFrame = requestAnimationFrame(() => {
        this.resizeFrame = 0;
        this.resize();
      });
    }

    resize() {
      if (!this.context || !this.root) return;

      const bounds = this.root.getBoundingClientRect();
      this.width = Math.max(1, Math.round(bounds.width));
      this.height = Math.max(1, Math.round(bounds.height));
      this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);

      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.render();
    }

    start() {
      if (motionQuery.matches || document.hidden || this.frame || !this.context) {
        return;
      }
      this.lastTime = performance.now();
      this.frame = requestAnimationFrame(this.boundAnimate);
    }

    stop() {
      if (!this.frame) return;
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }

    animate(time) {
      const delta = Math.min(0.04, Math.max(0, (time - this.lastTime) / 1000));
      this.lastTime = time;

      this.age += delta;

      // The line comes to rest as the pointer nears a link, so that the link
      // can be caught, and picks up again softly once the pointer leaves.
      const calm = this.calmness();
      const targetSpeed = 0.078 * calm;
      this.speed += (targetSpeed - this.speed) * (1 - Math.exp(-delta * (calm < 1 ? 9 : 2.4)));
      this.spin = (this.spin + delta * this.speed) % (Math.PI * 2);

      const smoothing = 1 - Math.exp(-delta * 3.6 * calm);
      this.tiltX += (this.targetTiltX - this.tiltX) * smoothing;
      this.tiltY += (this.targetTiltY - this.tiltY) * smoothing;

      this.render();
      this.frame = requestAnimationFrame(this.boundAnimate);
    }

    // 1 when the pointer is far from every link, 0 when it is on or near one.
    calmness() {
      if (this.activeAction !== null) return 0;
      if (!this.pointer.active) return 1;
      const root = this.root.getBoundingClientRect();
      const x = this.pointer.x + root.left;
      const y = this.pointer.y + root.top;
      let nearest = Infinity;
      Object.values(this.actions).forEach(({ element }) => {
        if (!element) return;
        const box = element.getBoundingClientRect();
        nearest = Math.min(
          nearest,
          Math.hypot(
            Math.max(box.left - x, 0, x - box.right),
            Math.max(box.top - y, 0, y - box.bottom)
          )
        );
      });
      return clamp((nearest - 26) / 120, 0, 1);
    }

    projectModel() {
      const mobile = this.width <= 760;
      const compact = this.height < 650 && !mobile;
      const centerX = this.width * (mobile ? 0.5 : 0.55);
      const centerY = this.height * (mobile ? 0.7 : compact ? 0.7 : 0.66);
      const scale = Math.min(
        this.width * (mobile ? 0.135 : 0.135),
        this.height * (mobile ? 0.205 : 0.23)
      );
      const perspective = 7;
      const spin = this.spin + this.tiltX * 0.62;
      const yaw = -0.08 + this.tiltY;
      const roll = -0.105 + this.tiltY * 0.16 + this.tiltX * 0.08;
      const cosSpin = Math.cos(spin);
      const sinSpin = Math.sin(spin);
      const cosYaw = Math.cos(yaw);
      const sinYaw = Math.sin(yaw);
      const cosRoll = Math.cos(roll);
      const sinRoll = Math.sin(roll);

      this.projected = this.model.map((point) => {
        const spunY = point.y * cosSpin - point.z * sinSpin;
        const spunZ = point.y * sinSpin + point.z * cosSpin;

        const yawedX = point.x * cosYaw + spunZ * sinYaw;
        const yawedZ = -point.x * sinYaw + spunZ * cosYaw;

        const rolledX = yawedX * cosRoll - spunY * sinRoll;
        const rolledY = yawedX * sinRoll + spunY * cosRoll;
        const perspectiveScale = perspective / (perspective - yawedZ);

        return {
          x: centerX + rolledX * scale * perspectiveScale,
          y: centerY + rolledY * scale * perspectiveScale,
          z: yawedZ,
          depth: clamp((yawedZ + 1.7) / 3.4, 0, 1)
        };
      });
    }

    updateActionPositions() {
      const bounds = this.root.getBoundingClientRect();

      Object.values(this.actions).forEach((action) => {
        const point = this.projected[action.index];
        if (!point || !action.element) return;

        action.element.style.setProperty("--node-x", `${point.x.toFixed(2)}px`);
        action.element.style.setProperty("--node-y", `${point.y.toFixed(2)}px`);
      });

      // On narrow screens the Travel label hangs below its dot, clear of the
      // CV and LinkedIn labels.
      const { cv, travel, linkedin } = this.actions;
      const isDropped = this.width <= 760;
      const outerBottom = isDropped
        ? Math.max(
            ...[cv, linkedin].map(
              ({ element }) =>
                element?.querySelector(".line-node__label")?.getBoundingClientRect().bottom ?? 0
            )
          )
        : 0;
      const { element, index } = travel;
      if (!element) return;
      element.classList.toggle("is-label-dropped", isDropped);
      if (isDropped) {
        const nodeY = this.projected[index].y + bounds.top;
        element.style.setProperty("--label-drop", `${Math.max(12, outerBottom + 10 - nodeY)}px`);
      } else {
        element.style.removeProperty("--label-drop");
      }
    }

    nearestVertex() {
      if (!this.pointer.active || this.activeAction !== null || motionQuery.matches) {
        return null;
      }

      const maximumDistance = Math.min(220, this.width * 0.22);
      let nearest = null;

      this.projected.forEach((point, index) => {
        const distance = Math.hypot(
          this.pointer.x - point.x,
          this.pointer.y - point.y
        );
        if (distance >= maximumDistance || (nearest && distance >= nearest.distance)) {
          return;
        }
        nearest = { index, point, distance, maximumDistance };
      });

      return nearest;
    }

    drawProjection(context) {
      const offsetY = Math.min(38, this.height * 0.045);
      const shadowPoints = this.projected.map((point) => ({
        x: point.x + point.z * 7,
        y: point.y + offsetY + point.z * 4
      }));

      context.save();
      context.lineCap = "round";
      context.lineJoin = "round";
      context.strokeStyle = "rgba(165, 139, 79, 0.11)";
      context.lineWidth = 0.8;
      context.setLineDash([2, 7]);
      context.beginPath();
      shadowPoints.forEach((point, index) => {
        if (index === 0) context.moveTo(point.x, point.y);
        else context.lineTo(point.x, point.y);
      });
      context.stroke();
      context.setLineDash([]);

      context.strokeStyle = "rgba(114, 93, 47, 0.075)";
      context.lineWidth = 0.65;
      for (let index = 1; index < this.projected.length - 1; index += 2) {
        context.beginPath();
        context.moveTo(this.projected[index].x, this.projected[index].y);
        context.lineTo(shadowPoints[index].x, shadowPoints[index].y);
        context.stroke();
      }
      context.restore();
    }

    drawLine(context, emphasizedIndex) {
      context.save();
      context.lineCap = "round";
      context.lineJoin = "round";

      // The line draws itself once, from CV to LinkedIn.
      const segments = this.projected.length - 1;
      const progress = motionQuery.matches ? 1 : clamp(this.age / 1.5, 0, 1);
      const drawn = (1 - (1 - progress) ** 3) * segments;

      for (let index = 0; index < Math.min(segments, drawn); index += 1) {
        const start = this.projected[index];
        const next = this.projected[index + 1];
        const part = Math.min(1, drawn - index);
        const end = {
          x: start.x + (next.x - start.x) * part,
          y: start.y + (next.y - start.y) * part,
          depth: next.depth
        };
        const depth = (start.depth + end.depth) / 2;
        const emphasized =
          emphasizedIndex !== null &&
          (index === emphasizedIndex || index + 1 === emphasizedIndex);

        context.strokeStyle = emphasized
          ? `rgba(165, 139, 79, ${0.52 + depth * 0.25})`
          : `rgba(24, 29, 25, ${0.22 + depth * 0.43})`;
        context.lineWidth = emphasized ? 1.5 : 0.8 + depth * 1.05;
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.lineTo(end.x, end.y);
        context.stroke();
      }

      this.projected.forEach((point, index) => {
        if (index === 0 || index === this.projected.length - 1 || index > drawn) return;
        const emphasized = index === emphasizedIndex;
        context.fillStyle = emphasized
          ? "rgba(165, 139, 79, 0.96)"
          : `rgba(24, 29, 25, ${0.42 + point.depth * 0.38})`;
        context.beginPath();
        context.arc(point.x, point.y, emphasized ? 3.25 : 1.7 + point.depth, 0, Math.PI * 2);
        context.fill();
      });
      context.restore();
    }

    // A glint of light that now and then runs along the line.
    drawGlint(context) {
      if (motionQuery.matches || this.age < 2) return;
      const cycle = ((this.age - 2) % 9) / 3.4;
      if (cycle > 1) return;

      const lengths = [0];
      for (let index = 1; index < this.projected.length; index += 1) {
        const a = this.projected[index - 1];
        const b = this.projected[index];
        lengths.push(lengths[index - 1] + Math.hypot(b.x - a.x, b.y - a.y));
      }
      const total = lengths[lengths.length - 1];
      const pointAt = (distance) => {
        let index = 1;
        while (index < lengths.length - 1 && lengths[index] < distance) index += 1;
        const t = (distance - lengths[index - 1]) / (lengths[index] - lengths[index - 1] || 1);
        const a = this.projected[index - 1];
        const b = this.projected[index];
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      };

      const reach = total * 0.09;
      const center = -reach + (total + reach * 2) * cycle;
      const pieces = 28;
      context.save();
      context.lineWidth = 1.7;
      context.lineCap = "round";
      for (let piece = 0; piece < pieces; piece += 1) {
        const from = center - reach + (reach * 2 * piece) / pieces;
        const to = from + (reach * 2) / pieces;
        if (from < 0 || to > total) continue;
        const a = pointAt(from);
        const b = pointAt(to);
        context.strokeStyle = `rgba(190, 160, 88, ${0.85 * Math.sin((Math.PI * (piece + 0.5)) / pieces) ** 2})`;
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
      }
      context.restore();
    }

    drawFeedback(context, nearest) {
      const activeIndex = this.activeAction;
      const point = activeIndex === null ? nearest?.point : this.projected[activeIndex];
      if (!point) return;

      const strength = nearest
        ? 1 - nearest.distance / nearest.maximumDistance
        : 1;
      const radius = 8 + strength * 7;

      context.save();
      context.strokeStyle = `rgba(165, 139, 79, ${0.2 + strength * 0.26})`;
      context.lineWidth = 0.8;
      context.beginPath();
      context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      context.stroke();

      if (nearest) {
        context.strokeStyle = `rgba(165, 139, 79, ${strength * 0.24})`;
        context.setLineDash([2, 6]);
        context.beginPath();
        context.moveTo(this.pointer.x, this.pointer.y);
        context.lineTo(point.x, point.y);
        context.stroke();
      }
      context.restore();
    }

    render() {
      const context = this.context;
      if (!context || !this.width || !this.height) return;

      context.clearRect(0, 0, this.width, this.height);
      this.projectModel();
      this.updateActionPositions();

      const nearest = this.nearestVertex();
      const emphasizedIndex = this.activeAction ?? nearest?.index ?? null;

      this.drawProjection(context);
      this.drawLine(context, emphasizedIndex);
      this.drawGlint(context);
      this.drawFeedback(context, nearest);
    }
  }

  if (canvas && landing) new FoldedLineScene(canvas, landing);
})();
