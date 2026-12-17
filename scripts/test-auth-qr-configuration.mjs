import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadFactory(relPath, factoryName, internals, globals = {}) {
  const source = fs
    .readFileSync(path.join(ROOT, relPath), "utf8")
    .replace(/^import .*$/gm, "")
    .replace(/^export function/m, "function");
  const sandbox = {
    internals,
    console,
    Date,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Math,
    Set,
    Map,
    Promise,
    ...globals
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(`${source}; globalThis.__factory = ${factoryName};`, sandbox);
  return sandbox.__factory;
}

function screenInternals(overrides = {}) {
  const I18n = { t: (key) => key };
  return {
    Router: { stack: [], back: () => {}, navigate: () => {} },
    ScreenUtils: {
      show: () => {},
      hide: () => {},
      indexFocusables: () => {},
      setInitialFocus: () => {}
    },
    AuthManager: { isAuthenticated: false },
    I18n,
    Platform: { isWebOS: () => false, getName: () => "webos" },
    LocalStore: { get: () => null, set: () => {}, remove: () => {} },
    QrLoginService: { start: async () => null, getLastError: () => "" },
    QrCodeGenerator: { generate: () => Promise.resolve() },
    GUEST_QR_BYPASS_KEY: "skipAuthQrGate",
    escapeHtml: (value) => String(value ?? ""),
    formatDuration: () => "00:00",
    parseQrExpiration: () => 0,
    focusNode: () => {},
    renderBrandWordmarkImage: () => "",
    PluginManager: {},
    ProfileManager: {},
    ServerConfigurationStore: { getActive: () => ({}) },
    WatchProgressStore: {},
    addonRepository: {},
    savedLibraryRepository: {},
    supportsEmailPasswordAuth: () => false,
    supportsTvLogin: () => false,
    connectedAccountIdentity: () => ({}),
    ...overrides
  };
}

test("unsupported server shows a configuration error instead of an inert QR frame", () => {
  const internals = screenInternals();
  const methods01 = loadFactory(
    "js/ui/screens/account/authQrSignInScreenMethods-01-mount.js",
    "createAuthQrSignInScreenMethods01",
    internals
  )();
  const methods03 = loadFactory(
    "js/ui/screens/account/authQrSignInScreenMethods-03-to-friendly-email-error.js",
    "createAuthQrSignInScreenMethods03",
    internals
  )();
  const screen = {
    ...methods01,
    ...methods03,
    isSignedIn: false,
    useEmailLogin: false,
    useQrLogin: false,
    onboardingMode: false
  };

  const content = screen.renderLoginContent();
  assert.match(content, /role="alert"/);
  assert.match(content, /auth\.qr\.notConfigured/);
  assert.doesNotMatch(content, /id="qr-container"/);

  const actions = screen.renderActions();
  assert.doesNotMatch(actions, /id="qr-refresh-btn"/);
  assert.match(actions, /id="qr-back-btn"/);
  assert.equal(screen.renderAuthMethodButtons(), "");
  assert.equal(screen.getCardSubtitle(), "auth.qr.notConfigured");
});

test("official server configuration supports login/password and QR sign-in", async () => {
  globalThis.__NUVIO_ENV__ = {
    NUVIO_SUPABASE_URL: "https://api.nuvio.tv",
    NUVIO_SUPABASE_ANON_KEY: "test-anon-key"
  };
  const { ServerConfigurationStore } = await import("../js/data/local/serverConfigurationStore.js");
  const { supportsEmailPasswordAuth, supportsTvLogin } =
    await import("../js/core/server/serverConfiguration.js");
  const configuration = ServerConfigurationStore.getActive({ getItem: () => null });
  assert.equal(configuration.isCustom, false);
  assert.equal(configuration.backendUrl, "https://api.nuvio.tv");
  assert.equal(supportsEmailPasswordAuth(configuration), true);
  assert.equal(supportsTvLogin(configuration), true);
});

test("login/password mode renders a dedicated login and password form", () => {
  const internals = screenInternals();
  const methods01 = loadFactory(
    "js/ui/screens/account/authQrSignInScreenMethods-01-mount.js",
    "createAuthQrSignInScreenMethods01",
    internals
  )();
  const methods03 = loadFactory(
    "js/ui/screens/account/authQrSignInScreenMethods-03-to-friendly-email-error.js",
    "createAuthQrSignInScreenMethods03",
    internals
  )();
  const screen = {
    ...methods01,
    ...methods03,
    isSignedIn: false,
    supportsEmailAuth: true,
    supportsQrAuth: true,
    useEmailLogin: true,
    useQrLogin: false,
    onboardingMode: false,
    email: "user@example.com",
    password: "secret",
    isEmailSubmitting: false,
    emailError: ""
  };

  const content = screen.renderLoginContent();
  assert.match(content, /id="auth-email-input"/);
  assert.match(content, /id="auth-password-input"/);
  assert.match(content, /id="auth-email-submit"/);
  assert.match(content, /type="text"/);
  assert.match(content, /type="password"/);
  assert.match(content, /auth\.email\.emailLabel/);
  assert.match(content, /auth\.email\.passwordLabel/);
  assert.doesNotMatch(content, /id="qr-container"/);

  const methodButtons = screen.renderAuthMethodButtons();
  assert.match(methodButtons, /id="auth-login-password-btn"/);
  assert.match(methodButtons, /id="auth-login-qr-btn"/);
  assert.match(methodButtons, /data-action="login-email"[^>]*aria-pressed="true"/);
  assert.match(methodButtons, /data-action="login-qr"[^>]*aria-pressed="false"/);
  assert.match(methodButtons, /server_options_login_with_email/);
  assert.match(methodButtons, /server_options_login_with_qr/);

  const actions = screen.renderActions();
  assert.doesNotMatch(actions, /id="qr-refresh-btn"/);
  assert.match(actions, /id="qr-back-btn"/);
  assert.equal(screen.getTitle(), "auth.login.title");
  assert.equal(screen.getCardSubtitle(), "auth.email.instruction");
});

test("method buttons switch between login/password and QR sign-in", () => {
  const internals = screenInternals();
  const methods02 = loadFactory(
    "js/ui/screens/account/authQrSignInScreenMethods-02-bind-controls.js",
    "createAuthQrSignInScreenMethods02",
    internals
  )();
  let renders = 0;
  let cleared = 0;
  let startedQr = 0;
  const screen = {
    ...methods02,
    isMounted: true,
    isLeaving: false,
    isSignedIn: false,
    supportsEmailAuth: true,
    supportsQrAuth: true,
    useEmailLogin: true,
    useQrLogin: false,
    isServerMenuOpen: false,
    isStartingQr: false,
    isPolling: false,
    isEmailSubmitting: false,
    qrStatusText: "",
    render() {
      renders += 1;
    },
    stopIntervals() {},
    clearQr() {
      cleared += 1;
    },
    startQr() {
      startedQr += 1;
      return Promise.resolve();
    },
    setStatus() {}
  };

  screen.toggleLoginMode(false);
  assert.equal(screen.useEmailLogin, false);
  assert.equal(screen.useQrLogin, true);
  assert.equal(startedQr, 1);
  assert.equal(renders, 1);

  screen.isStartingQr = false;
  screen.isPolling = false;
  screen.toggleLoginMode(true);
  assert.equal(screen.useEmailLogin, true);
  assert.equal(screen.useQrLogin, false);
  assert.equal(cleared, 2);
  assert.equal(renders, 2);
});

test("supported QR login still renders the QR frame and refresh action", () => {
  const internals = screenInternals();
  const methods01 = loadFactory(
    "js/ui/screens/account/authQrSignInScreenMethods-01-mount.js",
    "createAuthQrSignInScreenMethods01",
    internals
  )();
  const methods03 = loadFactory(
    "js/ui/screens/account/authQrSignInScreenMethods-03-to-friendly-email-error.js",
    "createAuthQrSignInScreenMethods03",
    internals
  )();
  const screen = {
    ...methods01,
    ...methods03,
    isSignedIn: false,
    supportsEmailAuth: true,
    supportsQrAuth: true,
    useEmailLogin: false,
    useQrLogin: true,
    onboardingMode: false
  };

  const content = screen.renderLoginContent();
  assert.match(content, /id="qr-container"/);
  assert.doesNotMatch(content, /role="alert"/);

  const methodButtons = screen.renderAuthMethodButtons();
  assert.match(methodButtons, /data-action="login-email"[^>]*aria-pressed="false"/);
  assert.match(methodButtons, /data-action="login-qr"[^>]*aria-pressed="true"/);

  const actions = screen.renderActions();
  assert.match(actions, /id="qr-refresh-btn"/);
  assert.match(actions, /data-action="refresh"/);
});

test("failed QR canvas rendering shows the unavailable state", async () => {
  const qrContainer = {
    innerHTML: "",
    querySelector: () => ({})
  };
  const manualText = { innerText: "" };
  const codeText = { innerText: "" };
  const expiryNode = { innerText: "" };
  const nodes = {
    "#qr-container": qrContainer,
    "#qr-manual-text": manualText,
    "#qr-code-text": codeText,
    "#qr-expiry": expiryNode
  };
  const internals = screenInternals({
    QrCodeGenerator: { generate: () => Promise.reject(new Error("library failed")) }
  });
  const methods02 = loadFactory(
    "js/ui/screens/account/authQrSignInScreenMethods-02-bind-controls.js",
    "createAuthQrSignInScreenMethods02",
    internals
  )();
  const screen = {
    ...methods02,
    container: { querySelector: (selector) => nodes[selector] || null }
  };

  screen.renderQr({
    loginUrl: "https://nuvio.tv/link?code=abc",
    verificationUri: "https://nuvio.tv/link",
    displayCode: "ABC",
    code: "device-code",
    expiresAt: 0
  });
  await Promise.resolve();
  await Promise.resolve();

  assert.match(qrContainer.innerHTML, /qr-code-unavailable/);
});
