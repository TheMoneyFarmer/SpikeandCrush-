'use strict';

window.TW = window.TW || {};

// Supabase Auth integration layer. Builds on top of the existing TW.setSession
// / TW.getToken / TW.api (main.js) rather than replacing them - those already
// do exactly what's needed for storing and sending the bearer token, and
// dozens of existing call sites depend on them working unchanged.
(function () {
  let supabaseClient = null;
  let googleClientId = null;

  // A friendly (not error-red) line inside a form's error slot, with an
  // optional "send it again" button. Cleared like any error on the next submit.
  TW.showAuthNotice = (el, text, resendBody) => {
    el.textContent = '';
    const box = document.createElement('div');
    box.style.cssText = 'color:var(--c-on, var(--text));font-size:14px;line-height:1.45;margin-bottom:8px;';
    box.textContent = text;
    if (resendBody) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Send it again';
      btn.style.cssText = 'display:block;margin-top:6px;padding:0;min-height:32px;background:none;border:0;color:inherit;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer;';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await TW.api('/api/auth/resend-verification', { method: 'POST', body: resendBody });
          btn.textContent = 'Sent. Check your inbox and spam folder.';
        } catch (e) {
          btn.disabled = false;
          btn.textContent = 'Could not send. Try again';
        }
      });
      box.appendChild(btn);
    }
    el.appendChild(box);
  };
  TW.showVerifyPrompt = (el, { email, username }) => TW.showAuthNotice(
    el,
    email
      ? `Almost there. We sent a link to ${email}. Click it to verify your email, then log in.`
      : 'Please verify your email first. Check your inbox for the link.',
    email ? { email } : { username }
  );

  // The Supabase URL/anon key come from the server's own .env (via
  // /api/config/public) rather than being hardcoded here, so the same
  // client bundle works against dev or prod depending only on which
  // deployment served it. The anon key is safe to expose client-side by
  // design - RLS enforces access, not secrecy of this key. Every exported
  // TW.* function below awaits `ready` first so nothing races this fetch.
  const ready = (async () => {
    if (!window.supabase) {
      console.error('[auth.js] the Supabase JS CDN script must be included before auth.js');
      return;
    }
    let config;
    try {
      const res = await fetch('/api/config/public');
      config = await res.json();
    } catch (e) {
      console.error('[auth.js] could not load Supabase config from server:', e.message);
      return;
    }
    if (!config.supabaseUrl || !config.supabaseAnonKey) {
      console.error('[auth.js] server did not return a Supabase URL/anon key');
      return;
    }
    supabaseClient = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
    window.supabaseClient = supabaseClient;
    googleClientId = config.googleClientId || null;

    setInterval(refreshTokenIfNeeded, 50 * 60 * 1000);

    supabaseClient.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        // Only react if WE still think we're logged in - avoids a redirect
        // loop on pages the SDK considers "signed out" before a session was
        // ever established (e.g. a fresh tab that hasn't logged in yet).
        if (TW.getToken()) {
          TW.clearSession();
          if (window.location.pathname !== '/' && !window.location.pathname.startsWith('/index')) {
            window.location.href = '/';
          }
        }
      }
      if (event === 'TOKEN_REFRESHED' && session) {
        localStorage.setItem('sc_token', session.access_token);
      }
    });
  })();

  // Stores the token/player via the existing helpers (so TW.api/TW.connectSocket
  // keep working unchanged) AND hydrates the Supabase SDK's own session state
  // via setSession. That second part matters: our login/register/oauth-callback
  // endpoints hand back raw access_token/refresh_token strings from a
  // server-side sign-in, so the client SDK has no idea a session exists until
  // told - without this, getSession()/auto-refresh/onAuthStateChange would
  // silently never fire for email+password users (only OAuth users, who sign
  // in via the SDK directly, would get it for free).
  TW.establishSession = async function establishSession(token, refreshToken, player) {
    TW.setSession(token, player);
    await ready;
    if (refreshToken && supabaseClient) {
      try {
        await supabaseClient.auth.setSession({ access_token: token, refresh_token: refreshToken });
      } catch (e) {
        console.warn('[auth.js] setSession failed (token refresh will not work for this session):', e.message);
      }
    }
  };

  // agreed: the button sits beside the "By continuing you agree" line, so a new
  // account made from it records Terms acceptance (read once by auth-callback).
  TW.loginWithGoogle = async function loginWithGoogle(agreed) {
    try {
      if (agreed === true) sessionStorage.setItem('sc_oauth_terms', '1');
      else sessionStorage.removeItem('sc_oauth_terms');
    } catch (_) {}
    await ready;
    if (!supabaseClient) return TW.toast('Sign-in is unavailable right now', 'danger');
    const { error } = await supabaseClient.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth-callback` },
    });
    if (error) TW.toast(error.message, 'danger');
  };

  // ---- Google's own sign-in button (Google Identity Services) ----
  // The redirect sign-in above sends Google a Supabase return address, so
  // Google's account picker says "continue to <project>.supabase.co". With
  // Google's button the picker names this site instead: Google hands the page
  // a signed ID token, Supabase verifies it (signInWithIdToken) and we finish
  // exactly like auth-callback does. If Google's script cannot load, the
  // page's normal button (loginWithGoogle) stays as the fallback.
  let gis = null; // { raw, hashed } nonce for this page, plus the Terms flag
  const loadGis = () => new Promise((resolve, reject) => {
    if (window.google && window.google.accounts && window.google.accounts.id) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => (window.google && window.google.accounts && window.google.accounts.id ? resolve() : reject(new Error('Google sign-in did not load')));
    s.onerror = () => reject(new Error('Google sign-in did not load'));
    setTimeout(() => reject(new Error('Google sign-in timed out')), 8000);
    document.head.appendChild(s);
  });
  async function makeNonce() {
    const raw = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return { raw, hashed: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('') };
  }

  // Same finish as auth-callback.html: create or load the player, store the
  // session, then go where the player was heading.
  TW.completeOAuthSignIn = async function completeOAuthSignIn(session, termsAccepted) {
    let firstTouch = null;
    try { firstTouch = JSON.parse(localStorage.getItem('sc_ft') || sessionStorage.getItem('sc_ft') || 'null'); } catch (_) {}
    const meta = (session.user && session.user.user_metadata) || {};
    const res = await fetch('/api/auth/oauth-callback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ name: meta.full_name || meta.name, firstTouch, termsAccepted: termsAccepted === true }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || 'Could not complete sign in.');
    await TW.establishSession(session.access_token, session.refresh_token, json.player);
    if (window.initOrientationLock) window.initOrientationLock();
    const redirect = TW.consumePostLoginRedirect ? TW.consumePostLoginRedirect() : null;
    window.location.href = redirect || '/trading-floor';
  };

  async function onGoogleCredential(resp) {
    try {
      if (TW.toast) TW.toast('Signing you in…', 'info');
      const { data, error } = await supabaseClient.auth.signInWithIdToken({ provider: 'google', token: resp.credential, nonce: gis.raw });
      if (error || !data || !data.session) throw error || new Error('Could not complete sign in.');
      await TW.completeOAuthSignIn(data.session, gis.agreed);
    } catch (e) {
      console.warn('[auth.js] Google sign-in failed:', e && e.message);
      if (TW.toast) TW.toast((e && e.message) || 'Google sign-in failed. Try again.', 'danger');
    }
  }

  // Put Google's button into `slot` and hide `fallback` (the page's own
  // button) once it is showing. agreed: the button sits beside the Terms line.
  TW.mountGoogleButton = async function mountGoogleButton(slot, { agreed = false, fallback = null } = {}) {
    if (!slot) return false;
    try {
      await ready;
      if (!supabaseClient || !googleClientId || !window.crypto || !crypto.subtle) return false;
      await loadGis();
      if (!gis) {
        gis = { ...(await makeNonce()), agreed };
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: onGoogleCredential,
          nonce: gis.hashed,
          context: 'signin',
          ux_mode: 'popup',
          itp_support: true,
          use_fedcm_for_button: true,
        });
      }
      gis.agreed = agreed;
      const width = Math.round(Math.max(220, Math.min(400, slot.clientWidth || (fallback && fallback.clientWidth) || 320)));
      window.google.accounts.id.renderButton(slot, { type: 'standard', theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', logo_alignment: 'center', width, locale: 'en' });
      slot.hidden = false;
      if (fallback) fallback.hidden = true;
      return true;
    } catch (e) {
      console.warn('[auth.js] Google button unavailable, using the redirect sign-in:', e && e.message);
      slot.hidden = true;
      if (fallback) fallback.hidden = false;
      return false;
    }
  };

  TW.handleForgotPassword = async function handleForgotPassword() {
    const email = prompt('Enter your email address:');
    if (!email) return;
    try {
      await TW.api('/api/auth/reset-password', { method: 'POST', body: { email } });
    } catch (e) {
      // The endpoint always returns success by design (never reveal whether
      // an email exists) - a thrown error here means the request itself
      // failed, not that the email was unknown.
    }
    alert('If that email exists, you will receive a reset link shortly.');
  };

  // Supabase access tokens are short-lived (1 hour) unlike the old 7-day
  // custom JWT, so this refresh loop is what keeps a long browsing/gameplay
  // session (e.g. a 20-minute Grand War) from silently expiring mid-match.
  async function refreshTokenIfNeeded() {
    if (!supabaseClient || !TW.getToken()) return null;
    try {
      const {
        data: { session },
        error,
      } = await supabaseClient.auth.getSession();
      if (error || !session) return null; // not hydrated (e.g. legacy tab) or genuinely signed out elsewhere
      if (session.access_token !== TW.getToken()) {
        localStorage.setItem('sc_token', session.access_token);
      }
      return session.access_token;
    } catch (e) {
      return null;
    }
  }
  TW.refreshTokenIfNeeded = async function refreshTokenIfNeededPublic() {
    await ready;
    return refreshTokenIfNeeded();
  };

  // Exposed so pages that touch window.supabaseClient directly (auth-callback,
  // reset-password) can await config load before checking it, instead of
  // racing the /api/config/public fetch this file kicks off above.
  TW.authReady = ready;
})();
