(() => {
  const stage = document.querySelector("#notes-stage");
  const canvas = document.querySelector("[data-spiral-canvas]");
  const nodeList = document.querySelector("[data-note-nodes]");
  const loadingState = document.querySelector("[data-notes-state]");
  const panel = document.querySelector("[data-note-panel]");
  const panelScrim = document.querySelector("[data-note-scrim]");
  const panelClose = document.querySelector("[data-note-close]");
  const panelIndex = document.querySelector("[data-note-index]");
  const panelMeta = document.querySelector("[data-note-meta]");
  const panelTitle = document.querySelector("[data-note-title]");
  const panelBody = document.querySelector("[data-note-body]");
  const liveStatus = document.querySelector("[data-note-status]");
  const backLink = document.querySelector("[data-transition-back]");

  if (!stage || !canvas || !nodeList || !panel || !panelBody) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const compactMode = window.matchMedia("(max-width: 759px), (hover: none), (pointer: coarse)");
  const markdownCache = new Map();
  const noteButtons = [];
  let notes = [];
  let activeIndex = -1;
  let pinned = false;
  let closeTimer = 0;
  let renderToken = 0;
  let lastTrigger = null;
  let restoringFocus = false;
  let mathQueue = Promise.resolve();

  const clamp = (value, minimum, maximum) => Math.min(maximum, Math.max(minimum, value));

  class SpiralCanvas {
    constructor(element, container) {
      this.canvas = element;
      this.container = container;
      this.context = element.getContext("2d");
      this.path = [];
      this.lengths = [];
      this.totalLength = 0;
      this.nodeCount = 0;
      this.activeNode = -1;
      this.width = 0;
      this.height = 0;
      this.dpr = 1;
      this.frame = 0;
      this.startTime = 0;
      this.visible = true;
      this.lastPanelPosition = 0;
      this.boundResize = this.resize.bind(this);
      this.boundDraw = this.draw.bind(this);

      window.addEventListener("resize", this.boundResize, { passive: true });
      document.addEventListener("visibilitychange", () => {
        this.visible = !document.hidden;
        if (!this.visible) {
          cancelAnimationFrame(this.frame);
          this.frame = 0;
        } else if (!reducedMotion.matches && !this.frame) {
          this.frame = requestAnimationFrame(this.boundDraw);
        }
      });
      reducedMotion.addEventListener?.("change", () => this.restart());
    }

    setCount(count) {
      this.nodeCount = count;
      const densityScale = clamp(
        1 - Math.max(0, count - 28) * 0.0009,
        0.82,
        1
      );
      const motionScales = [0.94, 1.06, 0.88, 1.03];
      motionScales.forEach((scale, index) => {
        const name = String.fromCharCode(97 + index);
        this.container.style.setProperty(
          `--spiral-scale-${name}`,
          (densityScale * scale).toFixed(4)
        );
      });
      this.startTime = performance.now();
      this.resize();
      this.restart();
    }

    setActive(index) {
      this.activeNode = index;
      if (reducedMotion.matches) this.draw(performance.now(), true);
    }

    restart() {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      if (reducedMotion.matches) {
        this.draw(performance.now(), true);
      } else if (this.visible) {
        this.frame = requestAnimationFrame(this.boundDraw);
      }
    }

    resize() {
      const rectangle = this.container.getBoundingClientRect();
      this.width = Math.max(1, rectangle.width);
      this.height = Math.max(1, rectangle.height);
      this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.canvas.style.width = `${this.width}px`;
      this.canvas.style.height = `${this.height}px`;
      this.context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.buildPath();
      this.positionNodes();
      if (activeIndex >= 0) positionPanel(noteButtons[activeIndex]);
      if (reducedMotion.matches) this.draw(performance.now(), true);
    }

    buildPath() {
      const compact = compactMode.matches;
      const centerX = this.width * (compact ? 0.56 : 0.69);
      const centerY = this.height * (compact ? 0.63 : 0.53);
      const minimumRadius = compact ? 20 : 30;
      const maximumRadius = compact
        ? Math.min(this.width * 0.43, this.height * 0.275)
        : Math.min(this.width * 0.325, this.height * 0.425);
      const turns = clamp(
        2.85 + Math.sqrt(Math.max(1, this.nodeCount)) * 0.34,
        3.15,
        11.5
      );
      const samples = Math.max(
        860,
        Math.ceil(turns * 150),
        this.nodeCount * 4
      );
      const startAngle = -Math.PI * 0.52;

      this.container.style.setProperty("--spiral-origin-x", `${centerX}px`);
      this.container.style.setProperty("--spiral-origin-y", `${centerY}px`);

      this.path = [];
      this.lengths = [];
      this.totalLength = 0;

      for (let index = 0; index <= samples; index += 1) {
        const progress = index / samples;
        const easedRadius = minimumRadius + (maximumRadius - minimumRadius) * progress;
        const angle = startAngle + turns * Math.PI * 2 * progress;
        const point = {
          x: centerX + Math.cos(angle) * easedRadius,
          y: centerY + Math.sin(angle) * easedRadius
        };
        const previous = this.path[this.path.length - 1];
        if (previous) this.totalLength += Math.hypot(point.x - previous.x, point.y - previous.y);
        this.path.push(point);
        this.lengths.push(this.totalLength);
      }
    }

    pointAt(fraction) {
      if (!this.path.length) return { x: this.width / 2, y: this.height / 2 };
      const target = clamp(fraction, 0, 1) * this.totalLength;
      let low = 0;
      let high = this.lengths.length - 1;

      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (this.lengths[middle] < target) low = middle + 1;
        else high = middle;
      }

      const nextIndex = clamp(low, 1, this.path.length - 1);
      const previousIndex = nextIndex - 1;
      const segmentStart = this.lengths[previousIndex];
      const segmentLength = Math.max(0.001, this.lengths[nextIndex] - segmentStart);
      const ratio = (target - segmentStart) / segmentLength;
      const first = this.path[previousIndex];
      const second = this.path[nextIndex];
      return {
        x: first.x + (second.x - first.x) * ratio,
        y: first.y + (second.y - first.y) * ratio
      };
    }

    positionNodes() {
      noteButtons.forEach((button, index) => {
        const fraction = (index + 0.7) / Math.max(this.nodeCount + 0.35, 1);
        const point = this.pointAt(fraction);
        const item = button.closest(".note-node-item");
        if (!item) return;
        item.style.setProperty("--node-x", `${point.x}px`);
        item.style.setProperty("--node-y", `${point.y}px`);
        item.style.setProperty("--node-delay", `${Math.min(index * 70, 560)}ms`);
        requestAnimationFrame(() => item.classList.add("is-positioned"));
      });
    }

    strokePath(context, endIndex) {
      if (endIndex < 1 || !this.path.length) return;
      context.beginPath();
      context.moveTo(this.path[0].x, this.path[0].y);
      for (let index = 1; index <= endIndex; index += 1) {
        context.lineTo(this.path[index].x, this.path[index].y);
      }
      context.stroke();
    }

    draw(time, forceComplete = false) {
      const context = this.context;
      const elapsed = Math.max(0, time - (this.startTime || time));
      const reveal = forceComplete || reducedMotion.matches ? 1 : clamp(elapsed / 1250, 0, 1);
      const endIndex = Math.max(1, Math.floor((this.path.length - 1) * reveal));

      context.clearRect(0, 0, this.width, this.height);
      context.save();
      context.lineCap = "round";
      context.lineJoin = "round";

      context.setLineDash([]);
      context.lineWidth = 0.8;
      context.strokeStyle = "rgba(23, 27, 25, 0.23)";
      this.strokePath(context, endIndex);

      context.setLineDash([1, 9]);
      context.lineDashOffset = 0;
      context.lineWidth = 1.15;
      context.strokeStyle = "rgba(162, 139, 76, 0.42)";
      this.strokePath(context, endIndex);
      context.setLineDash([]);

      if (this.activeNode >= 0 && this.nodeCount > 0) {
        const fraction = (this.activeNode + 0.7) / (this.nodeCount + 0.35);
        const point = this.pointAt(fraction);
        const halo = reducedMotion.matches ? 15 : 14 + Math.sin(time / 420) * 2;
        context.strokeStyle = "rgba(162, 139, 76, 0.38)";
        context.lineWidth = 0.75;
        context.beginPath();
        context.arc(point.x, point.y, halo, 0, Math.PI * 2);
        context.stroke();
      }

      context.restore();
      if (
        activeIndex >= 0 &&
        !compactMode.matches &&
        time - this.lastPanelPosition > 120
      ) {
        this.lastPanelPosition = time;
        positionPanel(noteButtons[activeIndex]);
      }
      if (!reducedMotion.matches && this.visible) {
        this.frame = requestAnimationFrame(this.boundDraw);
      } else {
        this.frame = 0;
      }
    }
  }

  const spiral = new SpiralCanvas(canvas, stage);

  const announce = (message) => {
    if (liveStatus) liveStatus.textContent = message;
  };

  const safeUrl = (value, kind) => {
    const candidate = value.trim();
    if (!candidate || /^\s*javascript:/i.test(candidate) || /^\s*vbscript:/i.test(candidate)) return false;
    if (kind === "image" && /^\s*data:/i.test(candidate)) return false;
    try {
      const parsed = new URL(candidate, document.baseURI);
      if (kind === "link" && parsed.protocol === "mailto:") return true;
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  };

  const sanitizeMarkup = (markup, mathTokens) => {
    const template = document.createElement("template");
    template.innerHTML = markup;
    const allowedTags = new Set([
      "A", "BLOCKQUOTE", "BR", "CODE", "DEL", "DIV", "EM", "H1", "H2", "H3", "H4", "H5", "H6",
      "HR", "IMG", "LI", "MARK", "OL", "P", "PRE", "SPAN", "STRONG", "SUB", "SUP", "TABLE", "TBODY",
      "TD", "TH", "THEAD", "TR", "UL"
    ]);
    const dropTags = new Set(["BASE", "EMBED", "FORM", "IFRAME", "INPUT", "LINK", "META", "OBJECT", "SCRIPT", "STYLE"]);

    Array.from(template.content.querySelectorAll("*")).forEach((element) => {
      if (!allowedTags.has(element.tagName)) {
        if (dropTags.has(element.tagName)) element.remove();
        else element.replaceWith(...element.childNodes);
        return;
      }

      Array.from(element.attributes).forEach((attribute) => {
        const name = attribute.name.toLowerCase();
        const allowed =
          (element.tagName === "A" && ["href", "title"].includes(name)) ||
          (element.tagName === "IMG" && ["src", "alt", "title", "width", "height"].includes(name)) ||
          (element.tagName === "CODE" && name === "class") ||
          (["TD", "TH"].includes(element.tagName) && name === "align");
        if (!allowed || name.startsWith("on") || name === "style") element.removeAttribute(attribute.name);
      });

      if (element.tagName === "A") {
        const href = element.getAttribute("href");
        if (!href || !safeUrl(href, "link")) element.removeAttribute("href");
        else {
          element.target = "_blank";
          element.rel = "noopener noreferrer";
        }
      }

      if (element.tagName === "IMG") {
        const source = element.getAttribute("src");
        if (!source || !safeUrl(source, "image")) element.remove();
        else {
          element.loading = "lazy";
          element.decoding = "async";
        }
      }

      if (element.tagName === "CODE") {
        const className = element.getAttribute("class") || "";
        if (className && !/^language-[a-z0-9_-]+$/i.test(className)) element.removeAttribute("class");
      }
    });

    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
    let textNode = walker.nextNode();
    while (textNode) {
      let value = textNode.nodeValue || "";
      mathTokens.forEach((token, index) => {
        value = value.split(`NOTEMATHTOKEN${index}ZZ`).join(token);
      });
      textNode.nodeValue = value;
      textNode = walker.nextNode();
    }

    return template.content;
  };

  const prepareMarkdown = (source) => {
    const codeTokens = [];
    const mathTokens = [];
    let protectedSource = source.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`/g, (value) => {
      const token = `NOTECODETOKEN${codeTokens.length}ZZ`;
      codeTokens.push(value);
      return token;
    });

    const protectMath = (pattern) => {
      protectedSource = protectedSource.replace(pattern, (value) => {
        const token = `NOTEMATHTOKEN${mathTokens.length}ZZ`;
        mathTokens.push(value);
        return token;
      });
    };

    protectMath(/\$\$[\s\S]*?\$\$/g);
    protectMath(/\\\[[\s\S]*?\\\]/g);
    protectMath(/\\\([\s\S]*?\\\)/g);
    protectMath(/\$(?!\$)(?:\\.|[^$\n])+?\$/g);
    protectedSource = protectedSource.replace(/==([\s\S]+?)==/g, "<mark>$1</mark>");
    codeTokens.forEach((token, index) => {
      protectedSource = protectedSource.split(`NOTECODETOKEN${index}ZZ`).join(token);
    });
    return { source: protectedSource, mathTokens };
  };

  const renderMarkdown = (source) => {
    if (!window.marked?.parse) {
      const pre = document.createElement("pre");
      pre.className = "note-panel__plain";
      pre.textContent = source;
      const fragment = document.createDocumentFragment();
      fragment.appendChild(pre);
      return fragment;
    }

    const prepared = prepareMarkdown(source);
    window.marked.setOptions({ gfm: true, breaks: false });
    return sanitizeMarkup(window.marked.parse(prepared.source), prepared.mathTokens);
  };

  const loadMarkdown = (note, refresh = false) => {
    if (refresh) markdownCache.delete(note.contentUrl);
    if (markdownCache.has(note.contentUrl)) return markdownCache.get(note.contentUrl);

    const request = fetch(note.contentUrl, { cache: refresh ? "reload" : "default" })
      .then((response) => {
        if (!response.ok) throw new Error(`Unable to load note (${response.status})`);
        return response.text();
      })
      .catch((error) => {
        markdownCache.delete(note.contentUrl);
        throw error;
      });
    markdownCache.set(note.contentUrl, request);
    return request;
  };

  const setPanelInert = (value) => {
    if (value) panel.setAttribute("inert", "");
    else panel.removeAttribute("inert");
  };

  const positionPanel = (trigger) => {
    if (!trigger || compactMode.matches || !panel.classList.contains("is-open")) return;
    const triggerRect = trigger.getBoundingClientRect();
    const panelWidth = Math.min(590, window.innerWidth - 48);
    const estimatedHeight = Math.min(panel.scrollHeight || 520, window.innerHeight * 0.74, 760);
    const margin = 24;
    let x = triggerRect.right + 18;
    if (x + panelWidth > window.innerWidth - margin) x = triggerRect.left - panelWidth - 18;
    x = clamp(x, margin, window.innerWidth - panelWidth - margin);
    const y = clamp(triggerRect.top - estimatedHeight * 0.16, 76, window.innerHeight - estimatedHeight - margin);
    panel.style.setProperty("--panel-x", `${x}px`);
    panel.style.setProperty("--panel-y", `${y}px`);
  };

  const clearCloseTimer = () => {
    window.clearTimeout(closeTimer);
    closeTimer = 0;
  };

  const closePanel = ({ restoreFocus = false, clearHash = false } = {}) => {
    clearCloseTimer();
    renderToken += 1;
    pinned = false;
    activeIndex = -1;
    panel.classList.remove("is-open", "is-pinned");
    panel.setAttribute("aria-hidden", "true");
    setPanelInert(true);
    document.body.classList.remove("is-note-open");
    panelScrim?.setAttribute("aria-hidden", "true");
    noteButtons.forEach((button) => {
      button.classList.remove("is-active");
      button.setAttribute("aria-expanded", "false");
    });
    spiral.setActive(-1);
    announce("Note closed.");
    if (clearHash && window.location.hash) history.replaceState(null, "", window.location.pathname + window.location.search);
    if (restoreFocus && lastTrigger && document.activeElement !== lastTrigger) {
      restoringFocus = true;
      lastTrigger.focus({ preventScroll: true });
      restoringFocus = false;
    }
  };

  const scheduleClose = () => {
    clearCloseTimer();
    if (pinned) return;
    closeTimer = window.setTimeout(() => closePanel(), 220);
  };

  const renderNote = async (index, shouldPin, trigger, refresh = false) => {
    const note = notes[index];
    if (!note) return;
    clearCloseTimer();
    const token = ++renderToken;
    activeIndex = index;
    pinned = shouldPin || pinned;
    lastTrigger = trigger || noteButtons[index] || lastTrigger;

    noteButtons.forEach((button, buttonIndex) => {
      const isActive = buttonIndex === index;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-expanded", String(isActive));
    });
    spiral.setActive(index);
    if (panelIndex) panelIndex.textContent = `Note ${String(index + 1).padStart(2, "0")} / ${String(notes.length).padStart(2, "0")}`;
    if (panelMeta) panelMeta.textContent = note.meta;
    if (panelTitle) panelTitle.textContent = note.title;
    panelBody.innerHTML = '<p class="note-panel__loading">Opening note…</p>';
    panel.classList.add("is-open");
    panel.classList.toggle("is-pinned", pinned);
    panel.setAttribute("aria-hidden", "false");
    setPanelInert(false);
    document.body.classList.add("is-note-open");
    panelScrim?.setAttribute("aria-hidden", "false");
    positionPanel(lastTrigger);
    announce(`${note.title} opened${pinned ? " and pinned" : ""}.`);

    try {
      const source = await loadMarkdown(note, refresh);
      if (token !== renderToken) return;
      const staging = document.createElement("div");
      staging.appendChild(renderMarkdown(source));

      staging.querySelectorAll("pre code").forEach((block) => {
        window.hljs?.highlightElement(block);
      });

      if (window.MathJax?.startup?.promise) await window.MathJax.startup.promise;
      if (token !== renderToken) return;
      if (window.MathJax?.typesetPromise) {
        mathQueue = mathQueue
          .catch(() => undefined)
          .then(async () => {
            if (token !== renderToken) return false;
            await window.MathJax.typesetPromise([staging]);
            return token === renderToken;
          });
        if (!(await mathQueue)) return;
      }

      window.MathJax?.typesetClear?.([panelBody]);
      panelBody.replaceChildren(...staging.childNodes);
      panelBody.scrollTop = 0;
      panelBody.querySelectorAll("img").forEach((image) => {
        image.addEventListener("load", () => positionPanel(lastTrigger), { once: true });
      });
      positionPanel(lastTrigger);
    } catch (error) {
      if (token !== renderToken) return;
      panelBody.innerHTML = "";
      const errorBox = document.createElement("div");
      errorBox.className = "note-panel__error";
      errorBox.textContent = error instanceof Error ? error.message : "The note could not be opened.";
      const retry = document.createElement("button");
      retry.className = "note-panel__retry";
      retry.type = "button";
      retry.textContent = "Try again";
      retry.addEventListener("click", () => renderNote(index, true, lastTrigger, true));
      errorBox.appendChild(document.createElement("br"));
      errorBox.appendChild(retry);
      panelBody.appendChild(errorBox);
      announce(`Unable to open ${note.title}.`);
    }
  };

  const activateByKeyboard = (event, index) => {
    let nextIndex = index;
    if (["ArrowRight", "ArrowDown"].includes(event.key)) nextIndex = (index + 1) % notes.length;
    else if (["ArrowLeft", "ArrowUp"].includes(event.key)) nextIndex = (index - 1 + notes.length) % notes.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = notes.length - 1;
    else return;

    event.preventDefault();
    noteButtons[nextIndex]?.focus({ preventScroll: true });
    renderNote(nextIndex, pinned, noteButtons[nextIndex]);
  };

  const buildNodes = () => {
    nodeList.innerHTML = "";
    noteButtons.length = 0;

    notes.forEach((note, index) => {
      const item = document.createElement("li");
      item.className = "note-node-item";
      const button = document.createElement("button");
      button.className = "note-node";
      button.type = "button";
      button.setAttribute("aria-controls", "note-panel");
      button.setAttribute("aria-expanded", "false");
      button.setAttribute("aria-label", `${note.title}. ${note.meta}`);
      button.dataset.noteIndex = String(index);

      const dot = document.createElement("span");
      dot.className = "note-node__dot";
      dot.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.className = "note-node__label";
      label.textContent = note.title;
      button.append(dot, label);
      item.appendChild(button);
      nodeList.appendChild(item);
      noteButtons.push(button);

      button.addEventListener("pointerenter", () => {
        if (!compactMode.matches && !pinned) renderNote(index, false, button);
      });
      button.addEventListener("pointerleave", scheduleClose);
      button.addEventListener("focus", () => {
        if (restoringFocus) return;
        if (!pinned) renderNote(index, false, button);
      });
      button.addEventListener("blur", scheduleClose);
      button.addEventListener("click", () => {
        if (pinned && activeIndex === index) closePanel({ restoreFocus: true, clearHash: true });
        else {
          pinned = true;
          renderNote(index, true, button);
          history.replaceState(null, "", `#${encodeURIComponent(note.id)}`);
        }
      });
      button.addEventListener("keydown", (event) => activateByKeyboard(event, index));
    });
  };

  const prefetchNotes = () => {
    const prefetch = () => notes.forEach((note) => loadMarkdown(note).catch(() => undefined));
    if ("requestIdleCallback" in window) window.requestIdleCallback(prefetch, { timeout: 1800 });
    else window.setTimeout(prefetch, 700);
  };

  const openFromHash = () => {
    const requestedId = decodeURIComponent(window.location.hash.slice(1));
    if (!requestedId) return;
    const index = notes.findIndex((note) => note.id === requestedId);
    if (index < 0) return;
    pinned = true;
    renderNote(index, true, noteButtons[index]);
  };

  const loadIndex = async () => {
    try {
      const response = await fetch("data/index.json", { cache: "no-cache" });
      if (!response.ok) throw new Error(`Unable to load the note index (${response.status})`);
      const data = await response.json();
      if (!data || !Array.isArray(data.notes) || !data.notes.length) throw new Error("The note index is empty.");
      notes = data.notes;
      buildNodes();
      spiral.setCount(notes.length);
      stage.setAttribute("aria-busy", "false");
      loadingState?.classList.add("is-hidden");
      prefetchNotes();
      openFromHash();
    } catch (error) {
      stage.setAttribute("aria-busy", "false");
      loadingState?.classList.add("is-error");
      if (loadingState) {
        const label = loadingState.querySelector("span:last-child");
        if (label) label.textContent = error instanceof Error ? error.message : "The notes could not be loaded.";
      }
    }
  };

  panel.addEventListener("pointerenter", clearCloseTimer);
  panel.addEventListener("pointerleave", scheduleClose);
  panel.addEventListener("focusin", clearCloseTimer);
  panelClose?.addEventListener("click", () => closePanel({ restoreFocus: true, clearHash: true }));
  panelScrim?.addEventListener("click", () => closePanel({ restoreFocus: true, clearHash: true }));

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && activeIndex >= 0) closePanel({ restoreFocus: true, clearHash: true });
  });

  compactMode.addEventListener?.("change", () => {
    spiral.resize();
    if (activeIndex >= 0) positionPanel(noteButtons[activeIndex]);
  });

  const canAnimateNavigation = (event) => {
    if (reducedMotion.matches || event.defaultPrevented || event.button !== 0) return false;
    return !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
  };

  backLink?.addEventListener("click", (event) => {
    if (!canAnimateNavigation(event)) return;
    event.preventDefault();
    document.body.classList.add("is-leaving");
    window.setTimeout(() => window.location.assign(backLink.href), 460);
  });

  window.addEventListener("pageshow", () => document.body.classList.remove("is-leaving"));
  loadIndex();
})();
