(() => {
  const canvas = document.querySelector("[data-fold-canvas]");
  const landing = document.querySelector(".landing");
  const transitionLink = document.querySelector("[data-notes-transition]");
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
      this.exiting = false;
      this.resizeFrame = 0;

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
        linkedin: {
          element: document.querySelector('[data-line-node="linkedin"]'),
          index: 5
        },
        atlas: {
          element: document.querySelector('[data-line-node="atlas"]'),
          index: 8
        },
        notes: {
          element: document.querySelector('[data-line-node="notes"]'),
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
          element.classList.remove("is-description-dismissed");
          this.hoveredAction = index;
          this.render();
        });

        element.addEventListener("pointerleave", () => {
          this.hoveredAction = null;
          this.render();
        });

        element.addEventListener("focus", () => {
          element.classList.remove("is-description-dismissed");
          this.focusedAction = index;
          this.render();
        });

        element.addEventListener("blur", () => {
          this.focusedAction = null;
          this.render();
        });
      });

      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          this.actions.atlas.element?.classList.add("is-description-dismissed");
        }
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

    setExiting(value) {
      this.exiting = value;
    }

    animate(time) {
      const delta = Math.min(0.04, Math.max(0, (time - this.lastTime) / 1000));
      this.lastTime = time;

      if (this.activeAction === null) {
        const smoothing = 1 - Math.exp(-delta * 3.6);
        this.tiltX += (this.targetTiltX - this.tiltX) * smoothing;
        this.tiltY += (this.targetTiltY - this.tiltY) * smoothing;
        this.spin = (this.spin + delta * (this.exiting ? 0.22 : 0.078)) %
          (Math.PI * 2);
      }

      this.render();
      this.frame = requestAnimationFrame(this.boundAnimate);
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

      Object.entries(this.actions).forEach(([name, action]) => {
        const point = this.projected[action.index];
        if (!point || !action.element) return;

        action.element.style.setProperty("--node-x", `${point.x.toFixed(2)}px`);
        action.element.style.setProperty("--node-y", `${point.y.toFixed(2)}px`);

        if (name === "atlas") {
          const description = action.element.querySelector(".line-node__description");
          if (description) {
            const linkBounds = action.element.getBoundingClientRect();
            const center = linkBounds.left + linkBounds.width / 2;
            const halfWidth = description.offsetWidth / 2;
            const shiftedCenter = clamp(center, halfWidth + 20, this.width - halfWidth - 20);
            action.element.style.setProperty("--description-shift", `${shiftedCenter - center}px`);
          }
        }

        if (name === "notes") {
          const viewportX = point.x + bounds.left;
          const viewportY = point.y + bounds.top;
          document.body.style.setProperty("--notes-x", `${viewportX.toFixed(2)}px`);
          document.body.style.setProperty("--notes-y", `${viewportY.toFixed(2)}px`);
        }
      });

      const atlas = this.actions.atlas.element;
      if (atlas && this.width <= 760) {
        const neighboringBottom = Math.max(
          ...Object.entries(this.actions)
            .filter(([name]) => name !== "atlas")
            .map(([, action]) =>
              action.element?.querySelector(".line-node__label")?.getBoundingClientRect().bottom ?? 0
            )
        );
        const nodeY = this.projected[this.actions.atlas.index].y + bounds.top;
        atlas.style.setProperty("--atlas-label-offset", `${Math.max(12, neighboringBottom + 10 - nodeY)}px`);
      } else {
        atlas?.style.removeProperty("--atlas-label-offset");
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

      for (let index = 0; index < this.projected.length - 1; index += 1) {
        const start = this.projected[index];
        const end = this.projected[index + 1];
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
        if (index === 0 || index === this.projected.length - 1) return;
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
      this.drawFeedback(context, nearest);
    }
  }

  const scene = canvas && landing ? new FoldedLineScene(canvas, landing) : null;

  const shouldAnimateNavigation = (event, link) => {
    if (motionQuery.matches || event.defaultPrevented || event.button !== 0) {
      return false;
    }
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return false;
    }
    return !link.target || link.target === "_self";
  };

  transitionLink?.addEventListener("click", (event) => {
    if (!shouldAnimateNavigation(event, transitionLink)) return;
    event.preventDefault();
    document.body.classList.add("is-leaving");
    scene?.setExiting(true);
    window.setTimeout(() => window.location.assign(transitionLink.href), 560);
  });

  window.addEventListener("pageshow", () => {
    document.body.classList.remove("is-leaving");
    scene?.setExiting(false);
  });
})();
