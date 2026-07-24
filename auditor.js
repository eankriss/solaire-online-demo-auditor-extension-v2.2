const CATEGORY_URLS = [
  {
    category: "Live Slots",
    url: "https://games.solaireonline.com/game-category/live-slots/"
  },
  {
    category: "Live Casino",
    url: "https://games.solaireonline.com/game-category/live-casino/"
  },
  {
    category: "E-Games",
    url: "https://games.solaireonline.com/game-category/e-games/"
  }
];

const BASE_ORIGIN = "https://games.solaireonline.com";

const state = {
  running: false,
  stopRequested: false,
  auditTabId: null,
  popupTabIds: new Set(),
  games: [],
  results: []
};

const element = {
  start: document.getElementById("start"),
  stop: document.getElementById("stop"),
  exportErrors: document.getElementById("export-errors"),
  exportAll: document.getElementById("export-all"),
  clearLog: document.getElementById("clear-log"),
  timeout: document.getElementById("timeout"),
  inventoryTolerance: document.getElementById("inventory-tolerance"),
  keepVisible: document.getElementById("keep-tab-visible"),
  statusBadge: document.getElementById("status-badge"),
  currentStep: document.getElementById("current-step"),
  progress: document.getElementById("progress"),
  progressLabel: document.getElementById("progress-label"),
  log: document.getElementById("log"),
  errorTable: document.getElementById("error-table"),
  errorCount: document.getElementById("error-count"),
  found: document.getElementById("metric-found"),
  tested: document.getElementById("metric-tested"),
  errors: document.getElementById("metric-errors"),
  working: document.getElementById("metric-working"),
  noDemo: document.getElementById("metric-no-demo"),
  review: document.getElementById("metric-review")
};

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function withTimeout(promise, milliseconds, message) {
  let timeoutId;

  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(message));
    }, milliseconds);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timeoutId);
  });
}

function log(message) {
  const timestamp = new Date().toLocaleTimeString();
  element.log.textContent += `[${timestamp}] ${message}\n`;
  element.log.scrollTop = element.log.scrollHeight;
}

function setStatus(label, className) {
  element.statusBadge.textContent = label;
  element.statusBadge.className = `badge ${className}`;
}

function setRunningUi(running) {
  element.start.disabled = running;
  element.stop.disabled = !running;
  element.timeout.disabled = running;
  if (element.inventoryTolerance) element.inventoryTolerance.disabled = running;
  element.keepVisible.disabled = running;
}

function updateProgress(current, total, label) {
  const percentage = total > 0
    ? Math.round((current / total) * 100)
    : 0;

  element.progress.value = percentage;
  element.progressLabel.textContent = `${percentage}%`;
  element.currentStep.textContent = label;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function updateMetrics() {
  const errors = state.results.filter(row => row.demoStatus === "Error").length;
  const working = state.results.filter(row => row.demoStatus === "Working").length;
  const noDemo = state.results.filter(row => row.demoStatus === "No Demo Button").length;
  const review = state.results.filter(row =>
    ["Needs Review", "Audit Failure"].includes(row.demoStatus)
  ).length;

  element.found.textContent = String(state.games.length);
  element.tested.textContent = String(state.results.length);
  element.errors.textContent = String(errors);
  element.working.textContent = String(working);
  element.noDemo.textContent = String(noDemo);
  element.review.textContent = String(review);

  element.exportErrors.disabled = errors === 0;
  element.exportAll.disabled = state.results.length === 0;

  renderErrorTable();
}

function renderErrorTable() {
  const errors = state.results.filter(row => row.demoStatus === "Error");
  element.errorCount.textContent =
    `${errors.length} result${errors.length === 1 ? "" : "s"}`;

  if (errors.length === 0) {
    element.errorTable.innerHTML = `
      <tr>
        <td colspan="4" class="empty">No confirmed errors yet.</td>
      </tr>
    `;
    return;
  }

  element.errorTable.innerHTML = errors.map(row => `
    <tr>
      <td>${escapeHtml(row.category)}</td>
      <td>${escapeHtml(row.gameName)}</td>
      <td>${escapeHtml(row.errorMessage || row.evidence)}</td>
      <td>
        <a
          href="${escapeHtml(row.gameUrl)}"
          target="_blank"
          rel="noreferrer"
        >Open game</a>
      </td>
    </tr>
  `).join("");
}

async function ensureAuditTab() {
  if (state.auditTabId !== null) {
    try {
      await chrome.tabs.get(state.auditTabId);
      return state.auditTabId;
    } catch {
      state.auditTabId = null;
    }
  }

  const tab = await chrome.tabs.create({
    url: "about:blank",
    active: element.keepVisible.checked
  });

  state.auditTabId = tab.id;
  return tab.id;
}

async function waitForTabComplete(tabId, timeoutMilliseconds = 60000) {
  return withTimeout(
    new Promise(resolve => {
      const listener = (updatedTabId, changeInfo) => {
        if (updatedTabId !== tabId) {
          return;
        }

        if (changeInfo.status === "complete") {
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      };

      chrome.tabs.onUpdated.addListener(listener);

      chrome.tabs.get(tabId).then(tab => {
        if (tab.status === "complete") {
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      }).catch(() => {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      });
    }),
    timeoutMilliseconds,
    "The browser tab took too long to finish loading."
  );
}

async function navigateTab(url) {
  const tabId = await ensureAuditTab();

  await chrome.tabs.update(tabId, {
    url,
    active: element.keepVisible.checked
  });

  try {
    await waitForTabComplete(tabId, 60000);
  } catch (error) {
    log(`Navigation warning: ${error.message}`);
  }

  await sleep(1000);
}

async function executeTopFrame(func, args = [], timeoutMilliseconds = 15000) {
  const tabId = await ensureAuditTab();

  const execution = chrome.scripting.executeScript({
    target: { tabId },
    world: "ISOLATED",
    func,
    args
  });

  const result = await withTimeout(
    execution,
    timeoutMilliseconds,
    "The page script did not respond."
  );

  return result?.[0]?.result;
}

async function executeAllFrames(
  tabId,
  func,
  args = [],
  timeoutMilliseconds = 15000
) {
  const execution = chrome.scripting.executeScript({
    target: {
      tabId,
      allFrames: true
    },
    world: "ISOLATED",
    func,
    args
  });

  return withTimeout(
    execution,
    timeoutMilliseconds,
    "Frame scanning timed out."
  );
}

async function collectCategory(category, url) {
  await navigateTab(url);
  log(`${category}: opened category page`);

  const result = await executeTopFrame(
    async (categoryName, baseOrigin) => {
      const normalize = value =>
        String(value || "").replace(/\s+/g, " ").trim();

      const isVisible = node => {
        if (!(node instanceof Element)) {
          return false;
        }

        const style = getComputedStyle(node);
        const rectangle = node.getBoundingClientRect();

        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number(style.opacity || "1") > 0 &&
          rectangle.width > 2 &&
          rectangle.height > 2
        );
      };

      const dismissOverlays = () => {
        const allowedPatterns = [
          /^accept(?: all)?$/i,
          /^i agree$/i,
          /^continue$/i,
          /^got it$/i,
          /^enter$/i,
          /^proceed$/i,
          /^allow all$/i,
          /^okay$/i,
          /^ok$/i
        ];

        const controls = [
          ...document.querySelectorAll(
            "button, a, [role='button'], input[type='button']"
          )
        ];

        for (const control of controls) {
          if (!isVisible(control)) {
            continue;
          }

          const text = normalize(
            control.innerText ||
            control.textContent ||
            control.getAttribute("value") ||
            control.getAttribute("aria-label")
          );

          if (allowedPatterns.some(pattern => pattern.test(text))) {
            try {
              control.click();
            } catch {
              // Ignore non-clickable overlays.
            }
          }
        }
      };

      const excludedPathPatterns = [
        /^\/?$/,
        /^\/game-category\//i,
        /^\/category\//i,
        /^\/tag\//i,
        /^\/provider\//i,
        /^\/promotions?\//i,
        /^\/sports?/i,
        /^\/login/i,
        /^\/register/i,
        /^\/account/i,
        /^\/contact/i,
        /^\/about/i,
        /^\/privacy/i,
        /^\/terms/i,
        /^\/responsible/i,
        /^\/faq/i
      ];

      const navigationWords = new Set([
        "home",
        "games",
        "live slots",
        "live casino",
        "e-games",
        "promotions",
        "sports",
        "login",
        "register",
        "sign in",
        "sign up",
        "contact",
        "about",
        "privacy",
        "terms",
        "load more",
        "view more",
        "show more"
      ]);

      const getCandidateGameLinks = () => {
        const candidates = new Map();

        const addCandidate = (rawUrl, node, fallbackText = "") => {
          let parsed;

          try {
            parsed = new URL(rawUrl, location.href);
          } catch {
            return;
          }

          if (parsed.origin !== baseOrigin) {
            return;
          }

          if (excludedPathPatterns.some(pattern => pattern.test(parsed.pathname))) {
            return;
          }

          parsed.hash = "";
          parsed.search = "";

          const normalizedPath = parsed.pathname.endsWith("/")
            ? parsed.pathname
            : `${parsed.pathname}/`;

          parsed.pathname = normalizedPath;

          const anchor = node instanceof HTMLAnchorElement
            ? node
            : node.closest?.("a");

          const card = node.closest?.(
            "[class*='game' i], [class*='card' i], [class*='tile' i], " +
            "[class*='item' i], article, li"
          );

          const image = (
            node.querySelector?.("img") ||
            card?.querySelector?.("img") ||
            anchor?.querySelector?.("img")
          );

          const titleNode = (
            card?.querySelector?.(
              "[class*='title' i], [class*='name' i], h2, h3, h4"
            ) ||
            node.querySelector?.(
              "[class*='title' i], [class*='name' i], h2, h3, h4"
            )
          );

          let label = normalize(
            image?.getAttribute("alt") ||
            titleNode?.textContent ||
            anchor?.getAttribute("aria-label") ||
            anchor?.getAttribute("title") ||
            fallbackText ||
            anchor?.innerText ||
            node.textContent
          );

          label = label
            .replace(
              /\b(?:hot|new|demo|play|play now|try demo|jackpot)\b/gi,
              " "
            )
            .replace(/\s+/g, " ")
            .trim();

          const slug = parsed.pathname
            .split("/")
            .filter(Boolean)
            .at(-1) || "";

          if (!label || navigationWords.has(label.toLowerCase())) {
            label = slug
              .replaceAll("-", " ")
              .replace(/\b\w/g, character => character.toUpperCase());
          }

          let score = 0;

          if (/\/game\//i.test(parsed.pathname)) {
            score += 10;
          }

          if (/\/games?\//i.test(parsed.pathname)) {
            score += 7;
          }

          if (/game/i.test(card?.className || "")) {
            score += 4;
          }

          if (card) {
            score += 2;
          }

          if (image) {
            score += 2;
          }

          if (titleNode) {
            score += 2;
          }

          if (
            anchor &&
            anchor.closest(
              "header, nav, footer, [role='navigation'], " +
              "[class*='menu' i], [class*='header' i], [class*='footer' i]"
            )
          ) {
            score -= 6;
          }

          if (navigationWords.has(label.toLowerCase())) {
            score -= 6;
          }

          if (score < 4) {
            return;
          }

          const gameUrl = parsed.href;

          if (!candidates.has(gameUrl)) {
            candidates.set(gameUrl, {
              category: categoryName,
              gameName: label,
              gameUrl
            });
          }
        };

        const anchors = [
          ...document.querySelectorAll("a[href]")
        ];

        for (const anchor of anchors) {
          addCandidate(anchor.href, anchor);
        }

        const dataNodes = [
          ...document.querySelectorAll(
            "[data-href], [data-url], [data-link], [data-game-url]"
          )
        ];

        for (const node of dataNodes) {
          const rawUrl =
            node.getAttribute("data-href") ||
            node.getAttribute("data-url") ||
            node.getAttribute("data-link") ||
            node.getAttribute("data-game-url");

          if (rawUrl) {
            addCandidate(rawUrl, node);
          }
        }

        return [...candidates.values()];
      };

      const findLoadMoreControl = () => {
        const controls = [
          ...document.querySelectorAll(
            "button, a, [role='button'], input[type='button'], input[type='submit']"
          )
        ].filter(isVisible);

        const patterns = [
          /^load more(?: .+)?$/i,
          /^view more(?: .+)?$/i,
          /^show more(?: .+)?$/i,
          /^see more(?: .+)?$/i,
          /load more.*games?/i,
          /view more.*games?/i,
          /show more.*games?/i
        ];

        return controls.find(control => {
          const text = normalize(
            control.innerText ||
            control.textContent ||
            control.getAttribute("value") ||
            control.getAttribute("aria-label")
          );

          return patterns.some(pattern => pattern.test(text));
        });
      };

      const waitForGrowth = async (beforeCount, timeoutMilliseconds) => {
        const started = Date.now();

        while (Date.now() - started < timeoutMilliseconds) {
          await new Promise(resolve => setTimeout(resolve, 400));

          if (getCandidateGameLinks().length > beforeCount) {
            return true;
          }
        }

        return false;
      };

      dismissOverlays();
      await new Promise(resolve => setTimeout(resolve, 800));

      let clicks = 0;
      let stagnantRounds = 0;
      let scrollOnlyRounds = 0;

      for (let round = 0; round < 1600; round += 1) {
        const beforeCount = getCandidateGameLinks().length;
        const control = findLoadMoreControl();

        if (control) {
          control.scrollIntoView({
            block: "center",
            behavior: "instant"
          });

          await new Promise(resolve => setTimeout(resolve, 300));

          try {
            control.click();
            clicks += 1;
          } catch {
            stagnantRounds += 1;
          }

          const grew = await waitForGrowth(beforeCount, 22000);

          if (grew) {
            stagnantRounds = 0;
          } else {
            stagnantRounds += 1;
          }

          if (stagnantRounds >= 7) {
            break;
          }

          continue;
        }

        window.scrollTo({
          top: document.documentElement.scrollHeight,
          behavior: "instant"
        });

        const grewByScrolling = await waitForGrowth(beforeCount, 2500);

        if (grewByScrolling) {
          scrollOnlyRounds = 0;
          continue;
        }

        scrollOnlyRounds += 1;

        if (scrollOnlyRounds >= 7) {
          break;
        }
      }

      window.scrollTo({
        top: 0,
        behavior: "instant"
      });

      return {
        clicks,
        games: getCandidateGameLinks()
      };
    },
    [category, BASE_ORIGIN],
    180000
  );

  const games = Array.isArray(result?.games)
    ? result.games
    : [];

  log(`${category}: Load More clicked ${result?.clicks ?? 0} time(s)`);
  log(`${category}: collected ${games.length} candidate game page(s)`);

  return games;
}

async function findDemoButtonAcrossFrames(tabId) {
  const scanFunction = () => {
    const normalize = value =>
      String(value || "").replace(/\s+/g, " ").trim();

    const isVisible = node => {
      if (!(node instanceof Element)) {
        return false;
      }

      const style = getComputedStyle(node);
      const rectangle = node.getBoundingClientRect();

      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity || "1") > 0 &&
        rectangle.width > 2 &&
        rectangle.height > 2
      );
    };

    const patterns = [
      /^try demo$/i,
      /^play demo$/i,
      /^demo play$/i,
      /^demo$/i,
      /^play for fun$/i,
      /^fun play$/i,
      /^practice play$/i,
      /^try for free$/i
    ];

    const controls = [
      ...document.querySelectorAll(
        "button, a, [role='button'], " +
        "input[type='button'], input[type='submit']"
      )
    ].filter(isVisible);

    const matchingControl = controls.find(control => {
      const text = normalize(
        control.innerText ||
        control.textContent ||
        control.getAttribute("value") ||
        control.getAttribute("aria-label") ||
        control.getAttribute("title")
      );

      return patterns.some(pattern => pattern.test(text));
    });

    const headings = [
      ...document.querySelectorAll("h1, h2, h3")
    ]
      .filter(isVisible)
      .map(node => normalize(node.innerText))
      .filter(Boolean);

    return {
      hasDemo: Boolean(matchingControl),
      buttonText: matchingControl
        ? normalize(
            matchingControl.innerText ||
            matchingControl.textContent ||
            matchingControl.getAttribute("value") ||
            matchingControl.getAttribute("aria-label")
          )
        : "",
      gameName:
        headings[0] ||
        normalize(document.title)
          .replace(/\s*[-|]\s*Solaire Online.*$/i, "") ||
        ""
    };
  };

  const scans = await executeAllFrames(
    tabId,
    scanFunction,
    [],
    15000
  );

  return scans.find(result => result.result?.hasDemo) || null;
}

async function clickDemoInFrame(tabId, frameId) {
  const clickFunction = () => {
    const normalize = value =>
      String(value || "").replace(/\s+/g, " ").trim();

    const isVisible = node => {
      if (!(node instanceof Element)) {
        return false;
      }

      const style = getComputedStyle(node);
      const rectangle = node.getBoundingClientRect();

      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity || "1") > 0 &&
        rectangle.width > 2 &&
        rectangle.height > 2
      );
    };

    const patterns = [
      /^try demo$/i,
      /^play demo$/i,
      /^demo play$/i,
      /^demo$/i,
      /^play for fun$/i,
      /^fun play$/i,
      /^practice play$/i,
      /^try for free$/i
    ];

    const controls = [
      ...document.querySelectorAll(
        "button, a, [role='button'], " +
        "input[type='button'], input[type='submit']"
      )
    ].filter(isVisible);

    const matchingControl = controls.find(control => {
      const text = normalize(
        control.innerText ||
        control.textContent ||
        control.getAttribute("value") ||
        control.getAttribute("aria-label") ||
        control.getAttribute("title")
      );

      return patterns.some(pattern => pattern.test(text));
    });

    if (!matchingControl) {
      return {
        clicked: false
      };
    }

    matchingControl.scrollIntoView({
      block: "center",
      behavior: "instant"
    });

    matchingControl.click();

    return {
      clicked: true
    };
  };

  const result = await withTimeout(
    chrome.scripting.executeScript({
      target: {
        tabId,
        frameIds: [frameId]
      },
      world: "ISOLATED",
      func: clickFunction
    }),
    15000,
    "The demo button could not be clicked."
  );

  return Boolean(result?.[0]?.result?.clicked);
}

async function scanTabFrames(tabId) {
  const scanFunction = () => {
    const normalize = value =>
      String(value || "").replace(/\s+/g, " ").trim();

    const isVisible = node => {
      if (!(node instanceof Element)) {
        return false;
      }

      const style = getComputedStyle(node);
      const rectangle = node.getBoundingClientRect();

      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity || "1") > 0 &&
        rectangle.width > 2 &&
        rectangle.height > 2
      );
    };

    const visibleTextNodes = [
      ...document.querySelectorAll(
        "body, main, section, article, div, p, span, h1, h2, h3, " +
        "[role='alert'], [class*='error' i], [class*='message' i]"
      )
    ]
      .filter(isVisible)
      .slice(0, 2500);

    const visibleText = normalize(
      visibleTextNodes
        .map(node => node.innerText || node.textContent || "")
        .join(" ")
    );

    const errorPatterns = [
      /network error(?:\s*[—-]\s*could not contact the server)?/i,
      /could not contact the server/i,
      /cannot contact the server/i,
      /connection (?:failed|refused|timed out|error)/i,
      /server (?:error|unavailable|not responding)/i,
      /service unavailable/i,
      /something went wrong/i,
      /temporarily unavailable/i,
      /currently unavailable/i,
      /game (?:is|was|has been) removed/i,
      /game unavailable/i,
      /game not available/i,
      /no game found/i,
      /failed to (?:load|launch|open|start)/i,
      /unable to (?:load|launch|open|start)/i,
      /error (?:loading|launching|opening|starting) (?:the )?game/i,
      /game launch error/i,
      /invalid game/i,
      /invalid session/i,
      /invalid token/i,
      /session expired/i,
      /access denied/i,
      /forbidden/i,
      /not available in your (?:country|region|location)/i,
      /geo(?:graphic)? restriction/i,
      /maintenance mode/i,
      /under maintenance/i,
      /request failed/i,
      /an unexpected error occurred/i,
      /error code\s*[:#]?\s*[a-z0-9_-]+/i
    ];

    let errorMessage = "";

    for (const pattern of errorPatterns) {
      const match = visibleText.match(pattern);

      if (!match) {
        continue;
      }

      const start = Math.max(0, (match.index || 0) - 100);
      errorMessage = visibleText
        .slice(start, start + 520)
        .trim();

      break;
    }

    const visibleControls = [
      ...document.querySelectorAll(
        "button, a, [role='button'], input[type='button']"
      )
    ].filter(isVisible);

    const retryControl = visibleControls.find(control => {
      const text = normalize(
        control.innerText ||
        control.textContent ||
        control.getAttribute("value") ||
        control.getAttribute("aria-label")
      );

      return /^(retry|try again|reload)$/i.test(text);
    });

    if (!errorMessage && retryControl) {
      errorMessage = normalize(
        retryControl.closest(
          "[role='dialog'], [class*='modal' i], " +
          "[class*='error' i], section, article, div"
        )?.innerText ||
        retryControl.parentElement?.innerText ||
        retryControl.innerText ||
        "Retry"
      ).slice(0, 520);
    }

    const surfaces = [
      ...document.querySelectorAll(
        "canvas, video, object, embed, iframe"
      )
    ].filter(node => {
      if (!isVisible(node)) {
        return false;
      }

      const rectangle = node.getBoundingClientRect();

      return (
        rectangle.width >= 280 &&
        rectangle.height >= 180
      );
    });

    const meaningfulNodes = document.body
      ? document.body.querySelectorAll(
          "img, svg, canvas, video, button, [role='button'], " +
          "input, [class*='reel' i], [class*='table' i]"
        ).length
      : 0;

    return {
      href: location.href,
      errorMessage,
      visibleSurfaceCount: surfaces.length,
      meaningfulNodes,
      visibleTextLength: visibleText.length,
      title: document.title
    };
  };

  const results = await executeAllFrames(
    tabId,
    scanFunction,
    [],
    15000
  );

  return results
    .map(result => result.result)
    .filter(Boolean);
}

async function getRelatedPopupTabs() {
  const allTabs = await chrome.tabs.query({});
  const related = allTabs.filter(tab =>
    tab.id !== undefined &&
    tab.id !== state.auditTabId &&
    (
      tab.openerTabId === state.auditTabId ||
      state.popupTabIds.has(tab.id)
    )
  );

  for (const tab of related) {
    state.popupTabIds.add(tab.id);
  }

  return related;
}

async function closeRelatedPopupTabs() {
  const tabIds = [...state.popupTabIds];
  state.popupTabIds.clear();

  for (const tabId of tabIds) {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // The tab may already be closed.
    }
  }
}

async function auditGame(game, timeoutSeconds) {
  await closeRelatedPopupTabs();
  await navigateTab(game.gameUrl);

  const tabId = await ensureAuditTab();
  const demoFrame = await findDemoButtonAcrossFrames(tabId);

  const gameName =
    demoFrame?.result?.gameName ||
    game.gameName ||
    game.gameUrl;

  if (!demoFrame) {
    return {
      ...game,
      gameName,
      demoButtonText: "",
      demoStatus: "No Demo Button",
      errorMessage: "",
      evidence: "No visible demo control was found.",
      checkedAt: new Date().toISOString()
    };
  }

  const clicked = await clickDemoInFrame(
    tabId,
    demoFrame.frameId
  );

  if (!clicked) {
    return {
      ...game,
      gameName,
      demoButtonText: demoFrame.result.buttonText || "",
      demoStatus: "Audit Failure",
      errorMessage: "The demo control was found but could not be clicked.",
      evidence: "Demo click failed.",
      checkedAt: new Date().toISOString()
    };
  }

  const started = Date.now();
  let stableWorkingScans = 0;
  let workingEvidence = "";

  while ((Date.now() - started) / 1000 < timeoutSeconds) {
    if (state.stopRequested) {
      throw new Error("Audit stopped by user.");
    }

    const targetTabs = [
      {
        id: tabId,
        label: "main test tab"
      }
    ];

    const popupTabs = await getRelatedPopupTabs();

    for (const popupTab of popupTabs) {
      if (popupTab.id !== undefined) {
        targetTabs.push({
          id: popupTab.id,
          label: "demo popup tab"
        });
      }
    }

    let detectedError = null;
    let detectedSurface = null;

    for (const target of targetTabs) {
      let scans;

      try {
        scans = await scanTabFrames(target.id);
      } catch (error) {
        log(`${gameName}: ${target.label} scan warning — ${error.message}`);
        continue;
      }

      const errorFrame = scans.find(scan => scan.errorMessage);

      if (errorFrame) {
        detectedError = {
          message: errorFrame.errorMessage,
          evidence: `Visible error in ${target.label}: ${errorFrame.href}`
        };
        break;
      }

      const activeFrame = scans.find(scan =>
        scan.visibleSurfaceCount > 0 ||
        (
          scan.href !== game.gameUrl &&
          scan.meaningfulNodes >= 8 &&
          scan.visibleTextLength >= 5
        )
      );

      if (activeFrame) {
        detectedSurface = {
          evidence:
            `Loaded interactive content in ${target.label}: ${activeFrame.href}`
        };
      }
    }

    if (detectedError) {
      return {
        ...game,
        gameName,
        demoButtonText: demoFrame.result.buttonText || "",
        demoStatus: "Error",
        errorMessage: detectedError.message,
        evidence: detectedError.evidence,
        checkedAt: new Date().toISOString()
      };
    }

    if (detectedSurface) {
      stableWorkingScans += 1;
      workingEvidence = detectedSurface.evidence;
    } else {
      stableWorkingScans = 0;
    }

    const elapsedSeconds = (Date.now() - started) / 1000;

    if (
      elapsedSeconds >= 12 &&
      stableWorkingScans >= 4
    ) {
      return {
        ...game,
        gameName,
        demoButtonText: demoFrame.result.buttonText || "",
        demoStatus: "Working",
        errorMessage: "",
        evidence: workingEvidence,
        checkedAt: new Date().toISOString()
      };
    }

    await sleep(1000);
  }

  return {
    ...game,
    gameName,
    demoButtonText: demoFrame.result.buttonText || "",
    demoStatus: "Needs Review",
    errorMessage: "",
    evidence:
      `No confirmed game surface or visible error appeared within ` +
      `${timeoutSeconds} seconds.`,
    checkedAt: new Date().toISOString()
  };
}


const EXPECTED_PUBLISHED_GAMES = 3391;
const INVENTORY_SITE_ORIGIN = "https://games.solaireonline.com";
const INVENTORY_STORAGE_KEY = "solaireV2Inventory";
const INVENTORY_DIAGNOSTICS_KEY = "solaireV2Diagnostics";
const INVENTORY_FILE_PREFIX = "solaire_online";
const INVENTORY_GAME_PATHS = ["^/game/[a-z0-9][a-z0-9_-]*/$", "^/games/[a-z0-9][a-z0-9_-]*/$"];

state.inventoryDiagnostics = {
  expectedPublished: EXPECTED_PUBLISHED_GAMES,
  apiGames: 0,
  domGames: 0,
  uniqueGames: 0,
  duplicateReferences: 0,
  status: "Not collected",
  endpoints: [],
  capturedTotals: [],
  collectedAt: ""
};

function normalizeInventoryUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  let parsed;
  try { parsed = new URL(rawUrl, INVENTORY_SITE_ORIGIN); } catch { return ""; }
  if (parsed.origin !== INVENTORY_SITE_ORIGIN) return "";
  parsed.hash = "";
  parsed.search = "";
  let path = parsed.pathname.replace(/\/+/g, "/");
  if (!path.endsWith("/")) path += "/";
  if (!INVENTORY_GAME_PATHS.some(source => new RegExp(source, "i").test(path))) return "";
  parsed.pathname = path;
  return parsed.href;
}

function inventoryNameFromUrl(url) {
  try {
    const slug = new URL(url).pathname.split("/").filter(Boolean).at(-1) || "";
    return slug.replaceAll("-", " ").replace(/\\b\\w/g, c => c.toUpperCase());
  } catch { return url; }
}

function addInventoryCandidate(map, candidate, sourceName, categoryName = "") {
  const gameUrl = normalizeInventoryUrl(candidate.gameUrl || candidate.url || candidate.href || candidate.link || candidate.permalink || "");
  if (!gameUrl) return false;
  const existing = map.get(gameUrl) || {
    category: categoryName || candidate.category || "",
    gameName: "",
    gameUrl,
    inventorySources: new Set()
  };
  const name = String(candidate.gameName || candidate.name || candidate.title || candidate.label || "").replace(/\\s+/g, " ").trim();
  if (name && (!existing.gameName || existing.gameName.length < 3)) existing.gameName = name;
  if (!existing.gameName) existing.gameName = inventoryNameFromUrl(gameUrl);
  if (categoryName) {
    const categories = new Set(String(existing.category || "").split(" / ").filter(Boolean));
    categories.add(categoryName);
    existing.category = [...categories].sort().join(" / ");
  }
  existing.inventorySources.add(sourceName);
  map.set(gameUrl, existing);
  return true;
}

function plainInventoryGame(game) {
  return {
    category: game.category || "",
    gameName: game.gameName || inventoryNameFromUrl(game.gameUrl),
    gameUrl: game.gameUrl,
    inventorySources: [...(game.inventorySources || [])].sort().join(" / ")
  };
}

function extractInventoryFromBody(body, mimeType = "") {
  const output = new Map();
  const totals = new Set();
  const add = item => addInventoryCandidate(output, item, "API response");

  const inspectTotal = (key, value) => {
    if (/^(?:total|total_count|totalCount|found_posts|foundPosts|recordsTotal|numFound)$/i.test(key)) {
      const number = Number(value);
      if (Number.isFinite(number) && number > 0 && number < 1000000) totals.add(number);
    }
  };

  const walk = (node, depth = 0) => {
    if (depth > 25 || node === null || node === undefined) return;
    if (Array.isArray(node)) { node.forEach(item => walk(item, depth + 1)); return; }
    if (typeof node !== "object") {
      if (typeof node === "string" && /(?:<a|\/game)/i.test(node)) extractHtml(node).forEach(add);
      return;
    }
    Object.entries(node).forEach(([key, value]) => inspectTotal(key, value));
    const urlKeys = ["game_url","gameUrl","permalink","url","link","href","public_url","publicUrl","detail_url","detailUrl"];
    let rawUrl = "";
    for (const key of urlKeys) {
      if (typeof node[key] === "string" && normalizeInventoryUrl(node[key])) { rawUrl = node[key]; break; }
    }
    if (rawUrl) {
      add({
        gameUrl: rawUrl,
        gameName: node.gameName || node.name || node.title || node.post_title || node.label || ""
      });
    }
    Object.values(node).forEach(value => walk(value, depth + 1));
  };

  const extractHtml = html => {
    const items = [];
    let doc;
    try { doc = new DOMParser().parseFromString(html, "text/html"); } catch { return items; }
    [...doc.querySelectorAll("a[href]")].forEach(anchor => {
      const gameUrl = normalizeInventoryUrl(anchor.getAttribute("href") || "");
      if (!gameUrl) return;
      const card = anchor.closest("[class*='game' i], [class*='card' i], [class*='tile' i], [class*='item' i], article, li");
      const image = anchor.querySelector("img") || card?.querySelector("img");
      const titleNode = card?.querySelector("[class*='title' i], [class*='name' i], h2, h3, h4");
      items.push({
        gameUrl,
        gameName: (image?.getAttribute("alt") || titleNode?.textContent || anchor.getAttribute("title") || anchor.textContent || "").replace(/\\s+/g, " ").trim()
      });
    });
    return items;
  };

  const trimmed = String(body || "").trim();
  if (!trimmed) return { games: [], totals: [] };
  if (String(mimeType).toLowerCase().includes("json") || trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try { walk(JSON.parse(trimmed)); } catch { /* continue as text/html */ }
  }
  if (/<(?:a|article|div)/i.test(trimmed) || String(mimeType).toLowerCase().includes("html")) {
    extractHtml(trimmed).forEach(add);
  }
  const rawPathRegex = /\/(?:game|games)\/[a-z0-9][a-z0-9_-]*\/?/gi;
  for (const match of trimmed.matchAll(rawPathRegex)) add({ gameUrl: `${INVENTORY_SITE_ORIGIN}${match[0]}` });
  return { games: [...output.values()].map(plainInventoryGame), totals: [...totals] };
}

class InventoryNetworkCapture {
  constructor(tabId) {
    this.tabId = tabId;
    this.attached = false;
    this.requests = new Map();
    this.games = new Map();
    this.endpoints = new Map();
    this.totals = new Set();
    this.pendingBodies = [];
    this.onEvent = this.onEvent.bind(this);
    this.onDetach = this.onDetach.bind(this);
  }

  async attach() {
    // Chromium-based browsers do not all accept the same requiredVersion value.
    // Brave, for example, may reject the legacy "0.1" value even though the
    // debugger API itself is available. Try current 1.x protocol versions first,
    // then fall back to the legacy value for older browser builds.
    const protocolVersions = ["1.3", "1.2", "1.1", "1.0", "0.1"];
    const failures = [];

    for (const version of protocolVersions) {
      try {
        await chrome.debugger.attach({ tabId: this.tabId }, version);
        this.protocolVersion = version;
        this.attached = true;
        break;
      } catch (error) {
        const message = error?.message || String(error);
        failures.push(`${version}: ${message}`);

        // A different debugger or DevTools session must be closed by the user;
        // trying another protocol version cannot resolve that condition.
        if (/already attached|another debugger|devtools/i.test(message)) {
          throw new Error(
            `Cannot start network inventory capture because this tab is already ` +
            `being debugged. Close DevTools or another debugging extension and try again. ` +
            `Browser message: ${message}`
          );
        }
      }
    }

    if (!this.attached) {
      throw new Error(
        `The browser rejected every supported debugger protocol version. ` +
        `Tried ${protocolVersions.join(", ")}. Details: ${failures.join(" | ")}`
      );
    }

    chrome.debugger.onEvent.addListener(this.onEvent);
    chrome.debugger.onDetach.addListener(this.onDetach);
    await chrome.debugger.sendCommand({ tabId: this.tabId }, "Network.enable", {
      maxTotalBufferSize: 100000000,
      maxResourceBufferSize: 15000000,
      maxPostDataSize: 1000000
    });
    try { await chrome.debugger.sendCommand({ tabId: this.tabId }, "Network.setCacheDisabled", { cacheDisabled: true }); } catch {}
    log(`Network-backed inventory capture enabled using debugger protocol ${this.protocolVersion}. The browser debugging banner is expected.`);
  }

  onDetach(source, reason) {
    if (source.tabId === this.tabId) {
      this.attached = false;
      log(`Network inventory capture detached: ${reason || "unknown reason"}`);
    }
  }

  onEvent(source, method, params) {
    if (source.tabId !== this.tabId) return;
    if (method === "Network.requestWillBeSent") {
      this.requests.set(params.requestId, {
        requestId: params.requestId,
        type: params.type || "",
        url: params.request.url,
        method: params.request.method,
        postData: params.request.postData || "",
        response: null
      });
      return;
    }
    if (method === "Network.responseReceived") {
      const request = this.requests.get(params.requestId) || {
        requestId: params.requestId, type: params.type || "", url: params.response.url, method: "GET", postData: "", response: null
      };
      request.response = {
        url: params.response.url,
        status: params.response.status,
        mimeType: params.response.mimeType || ""
      };
      this.requests.set(params.requestId, request);
      return;
    }
    if (method === "Network.loadingFinished") {
      const request = this.requests.get(params.requestId);
      if (!request?.response) return;
      const shouldRead = ["XHR", "Fetch", "Document"].includes(request.type) || /(?:json|html|text)/i.test(request.response.mimeType) || /(?:ajax|api|graphql|wp-json|load|more|games?)/i.test(request.response.url);
      if (!shouldRead) return;
      const promise = this.captureBody(request).catch(error => log(`Response capture warning: ${error.message}`));
      this.pendingBodies.push(promise);
    }
  }

  async captureBody(request) {
    let response;
    try {
      response = await chrome.debugger.sendCommand({ tabId: this.tabId }, "Network.getResponseBody", { requestId: request.requestId });
    } catch { return; }
    let body = response?.body || "";
    if (!body || body.length > 15000000) return;
    if (response.base64Encoded) { try { body = atob(body); } catch { return; } }
    const extracted = extractInventoryFromBody(body, request.response.mimeType);
    extracted.games.forEach(game => addInventoryCandidate(this.games, game, "API response"));
    extracted.totals.forEach(total => this.totals.add(total));
    let endpoint = request.response.url;
    try { const parsed = new URL(endpoint); endpoint = `${parsed.origin}${parsed.pathname}`; } catch {}
    const key = `${request.method} ${endpoint}`;
    const stat = this.endpoints.get(key) || { method: request.method, endpoint, responses: 0, gamesExtracted: 0, lastStatus: "" };
    stat.responses += 1;
    stat.gamesExtracted += extracted.games.length;
    stat.lastStatus = String(request.response.status);
    this.endpoints.set(key, stat);
  }

  async flush() {
    const pending = this.pendingBodies.splice(0);
    await Promise.allSettled(pending);
    await sleep(1200);
  }

  getGames() { return [...this.games.values()].map(plainInventoryGame); }
  getEndpoints() { return [...this.endpoints.values()].sort((a,b) => b.gamesExtracted - a.gamesExtracted || b.responses - a.responses); }

  async detach() {
    await this.flush();
    if (!this.attached) return;
    chrome.debugger.onEvent.removeListener(this.onEvent);
    chrome.debugger.onDetach.removeListener(this.onDetach);
    try { await chrome.debugger.detach({ tabId: this.tabId }); } catch {}
    this.attached = false;
  }
}

function mergeDomAndApiGames(domGames, apiGames) {
  const map = new Map();
  domGames.forEach(game => addInventoryCandidate(map, game, "Rendered page", game.category || ""));
  apiGames.forEach(game => addInventoryCandidate(map, game, "API response", game.category || ""));
  return [...map.values()].map(plainInventoryGame).sort((a,b) => a.category.localeCompare(b.category) || a.gameName.localeCompare(b.gameName));
}


function getInventoryTolerance() {
  const value = Number(element.inventoryTolerance?.value ?? 10);
  return Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 10;
}

function getInventoryDifference(count) {
  return Math.abs(Number(count || 0) - EXPECTED_PUBLISHED_GAMES);
}

function isInventoryAcceptable(count) {
  return getInventoryDifference(count) <= getInventoryTolerance();
}

function inventoryStatusForCount(count) {
  const numericCount = Number(count || 0);

  if (numericCount === EXPECTED_PUBLISHED_GAMES) {
    return "Complete";
  }

  if (numericCount > 0 && isInventoryAcceptable(numericCount)) {
    return "Near complete";
  }

  return numericCount < EXPECTED_PUBLISHED_GAMES
    ? "Incomplete"
    : "Over expected";
}

function updateInventorySummary() {
  const box = document.getElementById("inventory-summary");
  if (!box) return;

  const diagnostics = state.inventoryDiagnostics;
  const uniqueGames = Number(diagnostics.uniqueGames || 0);
  const missing = Math.max(0, EXPECTED_PUBLISHED_GAMES - uniqueGames);
  const over = Math.max(0, uniqueGames - EXPECTED_PUBLISHED_GAMES);
  const allowedDifference = getInventoryTolerance();
  const actualDifference = getInventoryDifference(uniqueGames);
  const accepted = uniqueGames > 0 && isInventoryAcceptable(uniqueGames);
  const status = uniqueGames > 0
    ? inventoryStatusForCount(uniqueGames)
    : (diagnostics.status || "Not collected");

  diagnostics.allowedDifference = allowedDifference;
  diagnostics.actualDifference = actualDifference;
  diagnostics.acceptedForDemoTesting = accepted;
  diagnostics.status = status;

  const statusClass =
    status === "Complete"
      ? "complete"
      : status === "Near complete"
        ? "near-complete"
        : "incomplete";

  box.className = `inventory-summary ${statusClass}`;
  box.innerHTML = `
    <strong>Inventory: ${escapeHtml(status)}</strong>
    <span>Expected: ${EXPECTED_PUBLISHED_GAMES.toLocaleString()}</span>
    <span>Unique: ${uniqueGames.toLocaleString()}</span>
    <span>API: ${Number(diagnostics.apiGames || 0).toLocaleString()}</span>
    <span>DOM: ${Number(diagnostics.domGames || 0).toLocaleString()}</span>
    <span>Missing: ${missing.toLocaleString()}</span>
    <span>Over: ${over.toLocaleString()}</span>
    <span>Allowed difference: ${allowedDifference.toLocaleString()}</span>
    <span>Duplicate references: ${Number(diagnostics.duplicateReferences || 0).toLocaleString()}</span>
  `;

  const inventoryButton = document.getElementById("export-inventory");
  const diagnosticsButton = document.getElementById("export-diagnostics");

  if (inventoryButton) inventoryButton.disabled = !state.games.length;
  if (diagnosticsButton) diagnosticsButton.disabled = !diagnostics.collectedAt;
}

function inventoryRowsToCsv(rows) {
  const headers = ["Category", "Game Name", "Game URL", "Inventory Sources"];
  const lines = [headers.map(csvEscape).join(",")];
  rows.forEach(row => lines.push([
    row.category || "", row.gameName || "", row.gameUrl || "", row.inventorySources || ""
  ].map(csvEscape).join(",")));
  return "\\uFEFF" + lines.join("\\r\\n");
}

async function downloadTextFile(text, filename, mimeType) {
  const url = `data:${mimeType};charset=utf-8,${encodeURIComponent(text)}`;
  await chrome.downloads.download({ url, filename, saveAs: true, conflictAction: "uniquify" });
}

function diagnosticsJson() {
  return JSON.stringify({
    siteOrigin: INVENTORY_SITE_ORIGIN,
    expectedPublished: EXPECTED_PUBLISHED_GAMES,
    ...state.inventoryDiagnostics,
    generatedAt: new Date().toISOString()
  }, null, 2);
}


function deduplicateGames(collectedGames) {
  const byUrl = new Map();

  for (const game of collectedGames) {
    if (!game?.gameUrl) {
      continue;
    }

    if (!byUrl.has(game.gameUrl)) {
      byUrl.set(game.gameUrl, {
        category: game.category,
        gameName: game.gameName,
        gameUrl: game.gameUrl
      });
      continue;
    }

    const existing = byUrl.get(game.gameUrl);
    const categories = new Set(
      String(existing.category || "")
        .split(" / ")
        .filter(Boolean)
    );

    categories.add(game.category);
    existing.category = [...categories].sort().join(" / ");

    if (
      (!existing.gameName || existing.gameName.length < 2) &&
      game.gameName
    ) {
      existing.gameName = game.gameName;
    }
  }

  return [...byUrl.values()].sort((first, second) =>
    first.category.localeCompare(second.category) ||
    first.gameName.localeCompare(second.gameName)
  );
}


async function startAudit() {
  if (state.running) return;

  state.running = true;
  state.stopRequested = false;
  state.games = [];
  state.results = [];
  state.inventoryDiagnostics = {
    expectedPublished: EXPECTED_PUBLISHED_GAMES,
    allowedDifference: getInventoryTolerance(),
    actualDifference: EXPECTED_PUBLISHED_GAMES,
    acceptedForDemoTesting: false,
apiGames: 0, domGames: 0, uniqueGames: 0, duplicateReferences: 0,
    status: "Collecting", endpoints: [], capturedTotals: [], collectedAt: ""
  };
  updateMetrics();
  updateInventorySummary();
  setRunningUi(true);
  setStatus("Collecting inventory", "running");
  element.log.textContent = "";
  updateProgress(0, 1, "Collecting complete inventory");

  let capture = null;
  try {
    const tabId = await ensureAuditTab();
    capture = new InventoryNetworkCapture(tabId);
    await capture.attach();

    const collectedGames = [];
    for (let categoryIndex = 0; categoryIndex < CATEGORY_URLS.length; categoryIndex += 1) {
      if (state.stopRequested) break;
      const category = CATEGORY_URLS[categoryIndex];
      updateProgress(categoryIndex, CATEGORY_URLS.length, `Collecting ${category.category}`);
      const games = await collectCategory(category.category, category.url);
      collectedGames.push(...games);
      await capture.flush();
      log(`${category.category}: rendered ${games.length} candidates; API inventory currently ${capture.getGames().length}.`);
    }

    if (state.stopRequested) throw new Error("Audit stopped by user.");
    await capture.flush();

    const apiGames = capture.getGames();
    state.games = mergeDomAndApiGames(collectedGames, apiGames);
    state.inventoryDiagnostics = {
      expectedPublished: EXPECTED_PUBLISHED_GAMES,
      apiGames: apiGames.length,
      domGames: deduplicateGames(collectedGames).length,
      uniqueGames: state.games.length,
      duplicateReferences: Math.max(0, collectedGames.length + apiGames.length - state.games.length),
      allowedDifference: getInventoryTolerance(),
      actualDifference: getInventoryDifference(state.games.length),
      acceptedForDemoTesting: isInventoryAcceptable(state.games.length),
      status: inventoryStatusForCount(state.games.length),
      endpoints: capture.getEndpoints(),
      capturedTotals: [...capture.totals].sort((a,b) => a-b),
      collectedAt: new Date().toISOString()
    };

    await chrome.storage.local.set({
      solaireAuditGames: state.games,
      solaireAuditResults: state.results,
      [INVENTORY_STORAGE_KEY]: state.games,
      [INVENTORY_DIAGNOSTICS_KEY]: state.inventoryDiagnostics
    });

    updateMetrics();
    updateInventorySummary();
    log(`Inventory collected: ${state.games.length.toLocaleString()} unique games; expected ${EXPECTED_PUBLISHED_GAMES.toLocaleString()}.`);


    const inventoryDifference = getInventoryDifference(state.games.length);
    const inventoryTolerance = getInventoryTolerance();

    if (!isInventoryAcceptable(state.games.length)) {
      throw new Error(
        `Demo testing blocked because inventory is ${state.games.length.toLocaleString()}, ` +
        `which differs from the expected ${EXPECTED_PUBLISHED_GAMES.toLocaleString()} ` +
        `by ${inventoryDifference.toLocaleString()} game(s). The allowed difference ` +
        `is ${inventoryTolerance.toLocaleString()}. Increase the Allowed inventory ` +
        `difference setting or inspect the Inventory and Diagnostics exports.`
      );
    }

    if (state.games.length !== EXPECTED_PUBLISHED_GAMES) {
      log(
        `Inventory is near complete: ${state.games.length.toLocaleString()} of ` +
        `${EXPECTED_PUBLISHED_GAMES.toLocaleString()} expected games ` +
        `(difference ${inventoryDifference.toLocaleString()}, allowed ` +
        `${inventoryTolerance.toLocaleString()}). Continuing demo testing with ` +
        `the collected inventory.`
      );
      setStatus("Testing demos — near complete", "running");
    }

    setStatus("Testing demos", "running");
    const timeoutSeconds = Number(element.timeout.value);
    for (let gameIndex = 0; gameIndex < state.games.length; gameIndex += 1) {
      if (state.stopRequested) break;
      const game = state.games[gameIndex];
      updateProgress(gameIndex, state.games.length, `Testing ${gameIndex + 1}/${state.games.length}: ${game.gameName}`);
      log(`Testing: ${game.category} — ${game.gameName} — ${game.gameUrl}`);
      let result;
      try {
        result = await withTimeout(auditGame(game, timeoutSeconds), (timeoutSeconds + 35) * 1000, "The per-game audit watchdog timed out.");
      } catch (error) {
        if (state.stopRequested) break;
        result = { ...game, demoButtonText: "", demoStatus: "Audit Failure", errorMessage: error.message, evidence: "The extension could not complete this game page.", checkedAt: new Date().toISOString() };
      }
      state.results.push(result);
      updateMetrics();
      log(`${result.gameName}: ${result.demoStatus}${result.errorMessage ? ` — ${result.errorMessage}` : ""}`);
      await chrome.storage.local.set({ solaireAuditGames: state.games, solaireAuditResults: state.results });
    }

    if (state.stopRequested) {
      setStatus("Stopped", "stopped");
      updateProgress(state.results.length, state.games.length || 1, "Audit stopped");
    } else {
      setStatus("Completed", "done");
      updateProgress(state.games.length, state.games.length || 1, "Audit completed");
      log(`Confirmed demo errors: ${state.results.filter(row => row.demoStatus === "Error").length}`);
    }
  } catch (error) {
    const stopped = state.stopRequested || /stopped by user/i.test(error.message);
    const inventoryStatus = inventoryStatusForCount(state.games.length);
    setStatus(
      stopped ? "Stopped" : inventoryStatus,
      stopped ? "stopped" : "error"
    );
    log(`${stopped ? "Stopped" : "Audit could not continue"}: ${error.message}`);
  } finally {
    if (capture) await capture.detach();
    state.running = false;
    setRunningUi(false);
    updateMetrics();
    updateInventorySummary();
    await closeRelatedPopupTabs();
  }
}


function csvEscape(value) {
  const text = String(value ?? "");

  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }

  return text;
}

function rowsToCsv(rows) {
  const fields = [
    ["category", "Category"],
    ["gameName", "Game Name"],
    ["gameUrl", "Game URL"],
    ["demoButtonText", "Demo Button"],
    ["demoStatus", "Demo Status"],
    ["errorMessage", "Error Message"],
    ["evidence", "Evidence"],
    ["checkedAt", "Checked At"]
  ];

  const lines = [
    fields.map(([, label]) => csvEscape(label)).join(",")
  ];

  for (const row of rows) {
    lines.push(
      fields
        .map(([key]) => csvEscape(row[key]))
        .join(",")
    );
  }

  return "\uFEFF" + lines.join("\r\n");
}

async function downloadCsv(rows, filename) {
  const csv = rowsToCsv(rows);
  const url =
    `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;

  await chrome.downloads.download({
    url,
    filename,
    saveAs: true,
    conflictAction: "uniquify"
  });
}


if (element.inventoryTolerance) {
  element.inventoryTolerance.addEventListener("input", () => {
    updateInventorySummary();
  });
}

element.start.addEventListener("click", startAudit);

element.stop.addEventListener("click", () => {
  state.stopRequested = true;
  element.stop.disabled = true;
  log("Stop requested. Finishing the current browser operation...");
});

element.exportErrors.addEventListener("click", async () => {
  const rows = state.results.filter(
    row => row.demoStatus === "Error"
  );

  await downloadCsv(
    rows,
    "solaire_online_demo_errors.csv"
  );
});

element.exportAll.addEventListener("click", async () => {
  await downloadCsv(
    state.results,
    "solaire_online_demo_audit_all.csv"
  );
});


const inventoryExportButton = document.getElementById("export-inventory");
const diagnosticsExportButton = document.getElementById("export-diagnostics");
if (inventoryExportButton) inventoryExportButton.addEventListener("click", async () => {
  await downloadTextFile(inventoryRowsToCsv(state.games), "solaire_online_inventory.csv", "text/csv");
});
if (diagnosticsExportButton) diagnosticsExportButton.addEventListener("click", async () => {
  await downloadTextFile(diagnosticsJson(), "solaire_online_inventory_diagnostics.json", "application/json");
});

element.clearLog.addEventListener("click", () => {
  element.log.textContent = "";
});

chrome.tabs.onCreated.addListener(tab => {
  if (
    state.running &&
    tab.id !== undefined &&
    tab.openerTabId === state.auditTabId
  ) {
    state.popupTabIds.add(tab.id);
  }
});

chrome.tabs.onRemoved.addListener(tabId => {
  state.popupTabIds.delete(tabId);

  if (tabId === state.auditTabId) {
    state.auditTabId = null;

    if (state.running) {
      state.stopRequested = true;
      log("The dedicated audit tab was closed. The audit will stop.");
    }
  }
});

(async () => {
  const saved = await chrome.storage.local.get([
    "solaireAuditGames",
    "solaireAuditResults"
  ]);

  if (Array.isArray(saved.solaireAuditGames)) {
    state.games = saved.solaireAuditGames;
  }

  if (Array.isArray(saved.solaireAuditResults)) {
    state.results = saved.solaireAuditResults;
  }

  const inventorySaved = await chrome.storage.local.get([INVENTORY_STORAGE_KEY, INVENTORY_DIAGNOSTICS_KEY]);
  if (Array.isArray(inventorySaved[INVENTORY_STORAGE_KEY])) state.games = inventorySaved[INVENTORY_STORAGE_KEY];
  if (inventorySaved[INVENTORY_DIAGNOSTICS_KEY]) state.inventoryDiagnostics = inventorySaved[INVENTORY_DIAGNOSTICS_KEY];

  updateMetrics();
  updateInventorySummary();

  if (state.results.length > 0) {
    log(`Restored ${state.results.length} saved result(s).`);
  }
})();
