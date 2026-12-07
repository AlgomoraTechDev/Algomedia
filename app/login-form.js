"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from "@firebase/auth";
import { getFirebaseAuth } from "../lib/firebase/client";
import { createClient } from "../lib/supabase/client";

export default function LoginForm({
  supabaseConfigured,
  firebaseConfigured,
}) {
  const router = useRouter();
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setNotice("");

    if (!supabaseConfigured) {
      setError("Supabase authentication is not configured yet.");
      return;
    }

    setBusy(true);
    try {
      const supabase = createClient();
      const result =
        mode === "signin"
          ? await supabase.auth.signInWithPassword({ email, password })
          : await supabase.auth.signUp({ email, password });

      if (result.error) throw result.error;
      if (mode === "signup" && !result.data.session) {
        setNotice("Check your email to confirm your account, then sign in.");
        return;
      }
      router.replace("/dashboard");
      router.refresh();
    } catch (authError) {
      setError(authError.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleSignIn() {
    setError("");
    setNotice("");

    if (!supabaseConfigured || !firebaseConfigured) {
      setError(
        "Google sign-in requires Firebase and Supabase configuration.",
      );
      return;
    }

    setBusy(true);
    let firebaseAuth;
    try {
      firebaseAuth = getFirebaseAuth();
      const firebaseCredential = await signInWithPopup(
        firebaseAuth,
        new GoogleAuthProvider(),
      );
      const googleCredential =
        GoogleAuthProvider.credentialFromResult(firebaseCredential);
      if (!googleCredential?.idToken) {
        throw new Error("Firebase did not return a Google ID token.");
      }

      await signOut(firebaseAuth);
      const { error: supabaseError } =
        await createClient().auth.signInWithIdToken({
          provider: "google",
          token: googleCredential.idToken,
        });
      if (supabaseError) throw supabaseError;

      router.replace("/dashboard");
      router.refresh();
    } catch (authError) {
      if (firebaseAuth) {
        try {
          await signOut(firebaseAuth);
        } catch (cleanupError) {
          setError(
            `${authError.message} Firebase sign-out also failed: ${cleanupError.message}`,
          );
          return;
        }
      }
      setError(authError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="brand-mark" aria-hidden="true">
          A
        </div>
        <p className="eyebrow">ALGOMEDIA</p>
        <h1 id="auth-title">
          {mode === "signin" ? "Welcome back" : "Create your account"}
        </h1>
        <p className="intro">
          {mode === "signin"
            ? "Sign in to manage your social content."
            : "Create an account to get started with Algomedia."}
        </p>

        {error && (
          <p className="error-message" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="success-message" role="status">
            {notice}
          </p>
        )}
        {!supabaseConfigured && (
          <div className="notice" role="status">
            <strong>Supabase setup is required.</strong>
            <span>
              Add your Supabase project URL and publishable key to{" "}
              <code>.env.local</code>.
            </span>
          </div>
        )}
        {supabaseConfigured && !firebaseConfigured && (
          <div className="notice" role="status">
            <strong>Google sign-in setup is required.</strong>
            <span>
              Add the Firebase web app values to <code>.env.local</code> locally
              or to Vercel Project Settings &gt; Environment Variables, then
              redeploy.
            </span>
          </div>
        )}

        <button
          className="google-button"
          type="button"
          onClick={handleGoogleSignIn}
          disabled={busy || !supabaseConfigured || !firebaseConfigured}
        >
          <GoogleIcon />
          Continue with Google
        </button>

        <div className="separator">
          <span>or continue with email</span>
        </div>

        <form className="auth-form" onSubmit={handleSubmit}>
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />

          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            autoComplete={
              mode === "signin" ? "current-password" : "new-password"
            }
            placeholder="At least 8 characters"
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />

          <button
            className="primary-button"
            type="submit"
            disabled={busy || !supabaseConfigured}
          >
            {busy
              ? "Please wait..."
              : mode === "signin"
                ? "Sign in"
                : "Create account"}
          </button>
        </form>

        <p className="auth-switch">
          {mode === "signin" ? "New to Algomedia?" : "Already have an account?"}{" "}
          <button
            type="button"
            onClick={() => {
              setMode(mode === "signin" ? "signup" : "signin");
              setError("");
              setNotice("");
            }}
          >
            {mode === "signin" ? "Create an account" : "Sign in"}
          </button>
        </p>
      </section>
      <footer>Algomedia · Your social content workspace</footer>
    </main>
  );
}

function GoogleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" width="18" height="18">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"
        transform="translate(0 5)"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.76 7.18l7.73 6C44.42 38.05 47 31.95 47 24.55Z"
        transform="translate(0 0)"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.41A14.4 14.4 0 0 1 9.75 24c0-1.53.27-3.01.75-4.41l-7.98-6.2A23.9 23.9 0 0 0 0 24c0 3.86.92 7.52 2.56 10.61l7.97-6.2Z"
        transform="translate(0 0)"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.91-5.8l-7.73-6c-2.14 1.44-4.89 2.3-8.18 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.2C6.51 42.62 14.62 48 24 48Z"
        transform="translate(0 0)"
      />
    </svg>
  );
}

