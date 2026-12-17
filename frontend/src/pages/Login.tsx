import { useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Navigate, useNavigate } from "react-router-dom";
import { errorMessage, hasToken } from "../api";
import { useAuth } from "../auth";
import { isValidEmail } from "../validation";

function LoginArtwork() {
  return (
    <div className="login-artwork" aria-hidden="true">
      {/* Left studio / case-verification background props + warm amber tag */}
      <svg
        className="login-art-left"
        viewBox="0 0 460 440"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Faint magnifier + clipboard + pen silhouettes */}
        <circle cx="155" cy="145" r="78" fill="#E8EDF5" />
        <circle cx="155" cy="145" r="50" fill="#F3F5F9" />
        <rect
          x="198"
          y="206"
          width="26"
          height="110"
          rx="13"
          transform="rotate(-38 198 206)"
          fill="#E5EBF4"
        />
        <rect
          x="52"
          y="185"
          width="54"
          height="175"
          rx="8"
          transform="rotate(-12 52 185)"
          fill="#E8EDF5"
        />
        <rect
          x="64"
          y="196"
          width="30"
          height="14"
          rx="4"
          transform="rotate(-12 64 196)"
          fill="#DDE4EF"
        />
        <circle cx="48" cy="365" r="28" fill="#FFFFFF" opacity="0.7" />

        {/* Warm amber verified case tag (echoing the foreground accent prop) */}
        <g transform="rotate(-18 228 310)">
          <path
            d="M110 218 L244 218 L292 266 L292 386 C292 396 284 404 274 404 L110 404 C100 404 92 396 92 386 L92 236 C92 226 100 218 110 218 Z"
            fill="#F6D08A"
          />
          <path
            d="M206 218 L244 218 L292 266 L292 386 C292 396 284 404 274 404 L206 404 Z"
            fill="#F1BE63"
            opacity="0.72"
          />
          <circle cx="188" cy="312" r="44" fill="#F8DFAD" opacity="0.85" />
          <path
            d="M188 268 A44 44 0 0 1 232 312 L188 312 Z"
            fill="#EEAD3D"
            opacity="0.75"
          />
          <circle cx="262" cy="272" r="10" fill="#F3F5F9" />
          <circle
            cx="262"
            cy="272"
            r="10"
            stroke="#D6952B"
            strokeWidth="2.5"
          />
        </g>

        {/* Crisp ink string curve trailing beneath the card */}
        <path
          d="M276 238 C322 250 326 308 286 332 C254 352 246 394 314 398 C382 402 424 392 430 374 C434 358 394 348 332 362 C276 374 236 394 188 396"
          stroke="#1E293B"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>

      {/* Right studio lamp + case boxes + walking investigator */}
      <svg
        className="login-art-right"
        viewBox="0 0 480 460"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Soft studio lamp light cone & desk lamp */}
        <path d="M295 86 L470 198 L335 320 L248 112 Z" fill="#FFFFFF" opacity="0.58" />
        <rect x="336" y="34" width="12" height="108" rx="6" transform="rotate(24 336 34)" fill="#DCE3EE" />
        <rect x="334" y="130" width="12" height="186" rx="6" transform="rotate(-10 334 130)" fill="#DCE3EE" />
        <path d="M270 72 C286 42 326 42 342 74 L298 116 C272 106 262 88 270 72 Z" fill="#D5DEE9" />
        <circle cx="338" cy="134" r="9" fill="#CBD5E4" />

        {/* Stacked background case archive boxes */}
        <rect x="206" y="218" width="96" height="92" rx="6" fill="#E8EDF5" />
        <rect x="314" y="202" width="108" height="108" rx="6" fill="#E3E9F2" />
        <rect x="276" y="316" width="124" height="102" rx="6" fill="#E8EDF5" />

        {/* Investigator figure with briefcase & coffee */}
        {/* Back leg */}
        <path
          d="M174 274 L126 364 L106 410"
          stroke="#1E2B45"
          strokeWidth="22"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Front leg */}
        <path
          d="M214 270 L242 348 L272 414"
          stroke="#243352"
          strokeWidth="23"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Shoes */}
        <path d="M84 410 C84 404 96 402 114 408 L114 420 L80 420 C76 420 78 412 84 410 Z" fill="#172033" />
        <path d="M250 416 C252 410 264 408 282 412 L286 422 L248 424 C244 424 246 418 250 416 Z" fill="#172033" />

        {/* Torso / jacket & left arm holding coffee */}
        <path
          d="M164 148 C154 176 150 220 158 274 L228 272 C232 224 228 176 210 148 Z"
          fill="#FFFFFF"
        />
        <path
          d="M166 150 L118 202 L144 218"
          stroke="#4660B8"
          strokeWidth="16"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Coffee cup */}
        <path d="M100 184 L122 184 L118 214 L104 214 Z" fill="#23324D" />
        <rect x="97" y="179" width="28" height="6" rx="3" fill="#0F1E2E" />
        <rect x="102" y="193" width="18" height="9" fill="#F2B84B" />

        {/* Right arm swinging with shoulder case folder */}
        <path
          d="M210 156 L244 226 L266 286"
          stroke="#4660B8"
          strokeWidth="17"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="268" cy="292" r="9" fill="#3B53A8" />

        {/* Warm amber investigator shoulder satchel */}
        <path
          d="M174 150 L238 202"
          stroke="#2E4594"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <g transform="rotate(-10 236 226)">
          <rect x="192" y="190" width="84" height="64" rx="7" fill="#F5C35E" />
          <path d="M192 197 L234 228 L276 197" fill="#EDAF3C" />
          <path d="M192 197 L234 228 L276 197" stroke="#F8DA94" strokeWidth="2" />
        </g>

        {/* Head, bun & glasses */}
        <circle cx="192" cy="116" r="23" fill="#3F56AC" />
        <path d="M180 94 C180 78 200 72 214 84 C224 92 220 110 212 114 C202 106 188 106 180 94 Z" fill="#0E1B30" />
        <circle cx="196" cy="74" r="14" fill="#0E1B30" />
        {/* Glasses & crisp profile accent */}
        <circle cx="179" cy="114" r="7" stroke="#0F1E2E" strokeWidth="1.8" fill="none" />
        <line x1="186" y1="114" x2="199" y2="111" stroke="#0F1E2E" strokeWidth="1.8" />
        <path d="M169 116 L163 124 L170 126" fill="#F2B84B" />
      </svg>
    </div>
  );
}

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (hasToken()) return <Navigate to="/" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!isValidEmail(email)) {
      setError("Enter a valid email address.");
      return;
    }
    if (!password) {
      setError("Enter your password.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await login(email.trim(), password, remember);
      navigate("/");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page scene">
      <LoginArtwork />
      <form className="login-card" onSubmit={submit}>
        <div className="login-card-top">
          <div className="login-brand">
            <img
              src="/vipl-logo.png"
              alt="VIPL — Investigating the Best"
              className="login-brand-logo"
            />
          </div>
          <h2>Log in to your workspace</h2>
        </div>

        {error && <div className="form-error">{error}</div>}
        {forgotOpen && (
          <div className="login-help-banner">
            Password resets are managed by your administrator under{" "}
            <b>Staff → Reset password</b>.
          </div>
        )}

        <label>
          Email address
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            autoFocus
            autoCapitalize="none"
            spellCheck={false}
            placeholder="you@company.com"
            required
          />
        </label>

        <label>
          Password
          <div className="password">
            <input
              type={show ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              placeholder="Enter password"
            />
            <button
              type="button"
              className="password-eye"
              aria-label={show ? "Hide password" : "Show password"}
              onClick={() => setShow(!show)}
            >
              {show ? <EyeOff /> : <Eye />}
            </button>
            <button
              type="button"
              className="forgot-inline"
              onClick={() => setForgotOpen((v) => !v)}
            >
              Forgot?
            </button>
          </div>
        </label>

        <div className="form-row">
          <label className="check">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Keep me signed in
          </label>
        </div>

        <button className="primary submit" disabled={busy}>
          {busy ? "Logging in…" : "Log in"}
        </button>

        <div className="login-card-footer">
          <button
            type="button"
            className="login-secondary-btn"
            onClick={() => setForgotOpen((v) => !v)}
          >
            {forgotOpen ? "Hide help" : "Need access?"}
          </button>
          <p className="login-note">
            VIPL Case Management ·{" "}
            <span>Authorised investigation staff only</span>
          </p>
        </div>
      </form>
    </div>
  );
}
