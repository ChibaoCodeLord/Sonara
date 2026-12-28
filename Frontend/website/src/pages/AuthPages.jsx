import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CheckCircle2, Eye, EyeOff, AlertTriangle } from 'lucide-react';
import { useAppStore } from '../context/useAppStore';
import { ThemeToggle } from '../components/ui/ThemeControl';
import { SonaraWordmark } from '../components/brand/SonaraLogo';
import { InlineFieldError } from '../components/ui/DesignPrimitives';
import { makeTypoCover } from '../data/viSeedData';
import { login as adminSessionLogin } from '../services/adminService';

const posterCovers = [
  makeTypoCover('Đêm Sài Gòn', 'Sonara Chọn', '#243B4A'),
  makeTypoCover('Cà Phê Đá', 'Trần Minh Khôi', '#3C3227'),
  makeTypoCover('Phố Cũ Tháng 10', 'Hải Đăng', '#264238'),
  makeTypoCover('Tần Số 104', 'Vũ Thảo My', '#332C46'),
  makeTypoCover('Hà Nội 4 Mùa', 'Nhóm Gió Bắc', '#2D3A48'),
  makeTypoCover('Acoustic Mộc', 'Indie Việt', '#3B3629'),
];

function passwordStrength(pw) {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score += 1;
  return [
    { label: 'Chưa đủ độ dài', color: 'bg-sonara-track', pct: 15 },
    { label: 'Yếu', color: 'bg-sonara-error', pct: 35 },
    { label: 'Trung bình', color: 'bg-sonara-warning', pct: 60 },
    { label: 'Khá', color: 'bg-sonara-success', pct: 82 },
    { label: 'Mạnh', color: 'bg-sonara-success', pct: 100 },
  ][score];
}

export function AuthPage({ mode = 'login' }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [needs2fa, setNeeds2fa] = useState(false);
  const [name, setName] = useState('');
  const [agreedVoice, setAgreedVoice] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetStage, setResetStage] = useState('input'); // 'input' | 'sent' | 'done'

  const signInDemo = useAppStore(s => s.signInDemo);
  const signInWithApi = useAppStore(s => s.signInWithApi);
  const signUpWithApi = useAppStore(s => s.signUpWithApi);

  const title = {
    login: 'Đăng nhập Sonara',
    signup: 'Tạo tài khoản nghe nhạc',
    forgot: 'Khôi phục mật khẩu',
    reset: 'Đặt mật khẩu mới',
  }[mode];

  const strength = passwordStrength(password);

  const submit = async e => {
    e.preventDefault();
    setFormError('');
    const errs = {};

    if (mode !== 'reset' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      errs.email = 'Địa chỉ email chưa đúng định dạng.';
    }
    if (mode === 'signup' && name.trim().length < 2) {
      errs.name = 'Tên hiển thị cần ít nhất 2 ký tự.';
    }
    if (mode === 'login' && needs2fa && !/^\d{6}$/.test(otp.trim())) {
      errs.otp = 'Vui lòng nhập đúng mã xác thực 6 chữ số.';
    }
    if (mode !== 'forgot' && !needs2fa && password.length < 8) {
      errs.password = 'Mật khẩu cần ít nhất 8 ký tự.';
    }
    if (mode === 'signup' && !agreedVoice) {
      errs.agreedVoice = 'Bạn cần đồng ý điều khoản sử dụng và chính sách dữ liệu giọng nói.';
    }
    if (Object.keys(errs).length) {
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});

    if (mode === 'forgot') {
      setResetStage('sent');
      return;
    }
    if (mode === 'reset') {
      setResetStage('done');
      setPassword('');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signup') {
        try {
          await signUpWithApi(name.trim(), email.trim(), password);
        } catch (err) {
          if (err.status && err.status !== 500 && err.status !== 502 && err.status !== 503 && err.status !== 404) {
            throw err;
          }
          signInDemo(name.trim(), email.trim(), { onboarding_completed: false });
        }
        setPassword('');
        navigate('/onboarding', { replace: true });
        return;
      }

      let signedInUser = null;
      try {
        const res = await signInWithApi(email.trim(), password, needs2fa ? otp.trim() : undefined);
        if (res?.requires_2fa) {
          setNeeds2fa(true);
          return;
        }
        signedInUser = res;
      } catch (err) {
        if (err.status === 401 || err.status === 403 || err.status === 400 || err.status === 429) {
          throw err;
        }
        signInDemo(email.split('@')[0], email.trim(), { onboarding_completed: true });
      }

      if (signedInUser?.role === 'admin') {
        await adminSessionLogin(email.trim(), password, needs2fa ? otp.trim() : undefined);
      }

      setPassword('');
      setOtp('');
      setNeeds2fa(false);
      const next = params.get('next');
      const safeNext = next?.startsWith('/') && !next.startsWith('//') ? next : null;
      if (signedInUser?.role === 'admin') {
        navigate(safeNext || '/admin', { replace: true });
      } else {
        navigate(safeNext && !safeNext.startsWith('/admin') ? safeNext : '/', { replace: true });
      }
    } catch (err) {
      setFormError(err.message || 'Không đăng nhập được. Vui lòng kiểm tra lại thông tin.');
    } finally {
      setBusy(false);
    }
  };

  const quickLogin = (providerLabel) => {
    signInDemo(`${providerLabel} Listener`, `${providerLabel.toLowerCase()}@sonara.vn`, { onboarding_completed: false });
    navigate('/onboarding', { replace: true });
  };

  return (
    <div className="ui-auth text-sonara-text">
      <div className="fixed top-4 right-4 z-20"><ThemeToggle /></div>

      {/* Left: Editorial Vietnamese Album Cover Grid Poster */}
      <aside className="ui-auth-art">
        <Link to="/" className="inline-block"><SonaraWordmark size="lg" /></Link>

        <div className="grid grid-cols-3 gap-3 max-w-md my-auto">
          {posterCovers.map((src, i) => (
            <div key={i} className={`aspect-square rounded-[6px] overflow-hidden border border-white/10 ${i % 2 === 1 ? 'translate-y-4' : ''}`}>
              <img src={src} alt="" className="w-full h-full object-cover" />
            </div>
          ))}
        </div>

        <div className="space-y-2 max-w-md">
          <h2 className="text-[28px] font-bold tracking-[-0.025em] leading-snug text-[#F2EFEA]">
            Ngân nga một đoạn, tìm ra bài hát.
          </h2>
          <p className="text-[14px] text-[#A8A39B]">
            Nghe nhạc Việt Nam và quốc tế, lưu playlist cá nhân và nhận diện giai điệu bằng giọng hát.
          </p>
        </div>
      </aside>

      {/* Right: Single-column form */}
      <section className="ui-auth-body">
        <div>
          <div className="flex items-center justify-between mb-8">
            <Link to="/" className="ui-text-link"><ArrowLeft size={16} /> Về trang chủ</Link>
            <div className="lg:hidden"><SonaraWordmark size="md" /></div>
          </div>

          <h1 className="text-[28px] font-bold tracking-[-0.025em] mb-2">{title}</h1>
          <p className="text-[14px] text-sonara-secondary mb-6">
            {mode === 'login' && 'Tiếp tục không gian nghe nhạc của riêng bạn.'}
            {mode === 'signup' && 'Tạo tài khoản miễn phí để lưu playlist và lịch sử Hum.'}
            {mode === 'forgot' && 'Nhập email đã đăng ký để nhận liên kết đặt lại mật khẩu.'}
            {mode === 'reset' && 'Đặt mật khẩu mới có ít nhất 8 ký tự.'}
          </p>

          {(mode === 'forgot' && resetStage === 'sent') ? (
            <div role="status" className="ui-panel space-y-4">
              <CheckCircle2 className="text-sonara-success" size={28} />
              <h2 className="text-[18px] font-bold">Đã gửi hướng dẫn khôi phục</h2>
              <p className="text-[14px] text-sonara-secondary">
                Kiểm tra hộp thư <span className="font-mono text-sonara-text">{email}</span>. Nếu không thấy, kiểm tra mục Thư rác.
              </p>
              <div className="ui-actions pt-1">
                <Link className="ui-button" to="/reset-password">Mở bước đặt mật khẩu mới</Link>
                <Link className="ui-button ui-button-secondary" to="/login">Về đăng nhập</Link>
              </div>
            </div>
          ) : (mode === 'reset' && resetStage === 'done') ? (
            <div role="status" className="ui-panel space-y-4">
              <CheckCircle2 className="text-sonara-success" size={28} />
              <h2 className="text-[18px] font-bold">Đã cập nhật mật khẩu</h2>
              <p className="text-[14px] text-sonara-secondary">Bạn có thể đăng nhập lại bằng mật khẩu mới ngay bây giờ.</p>
              <Link className="ui-button w-full" to="/login">Đăng nhập ngay</Link>
            </div>
          ) : (
            <>
              {(mode === 'login' || mode === 'signup') && (
                <div className="grid grid-cols-2 gap-2.5 mb-5">
                  <button type="button" onClick={() => quickLogin('Google')} className="ui-button ui-button-secondary text-[13px]">
                    Tiếp tục với Google
                  </button>
                  <button type="button" onClick={() => quickLogin('Apple')} className="ui-button ui-button-secondary text-[13px]">
                    Tiếp tục với Apple
                  </button>
                </div>
              )}

              {(mode === 'login' || mode === 'signup') && (
                <div className="flex items-center gap-3 my-4 text-[12px] text-sonara-subtext">
                  <span className="flex-1 h-px bg-sonara-border" />
                  <span>hoặc bằng email</span>
                  <span className="flex-1 h-px bg-sonara-border" />
                </div>
              )}

              <form className="ui-form" onSubmit={submit} noValidate>
                {mode === 'signup' && (
                  <label className="ui-label">
                    Tên hiển thị
                    <input
                      autoComplete="nickname"
                      className="ui-field"
                      aria-invalid={!!fieldErrors.name}
                      maxLength={50}
                      value={name}
                      onChange={e => setName(e.target.value)}
                      placeholder="Ví dụ: Minh Anh"
                    />
                    <InlineFieldError message={fieldErrors.name} />
                  </label>
                )}

                {mode !== 'reset' && (
                  <label className="ui-label">
                    Email
                    <input
                      type="email"
                      autoComplete="email"
                      className="ui-field"
                      aria-invalid={!!fieldErrors.email}
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="ten@example.com"
                    />
                    <InlineFieldError message={fieldErrors.email} />
                  </label>
                )}

                {mode !== 'forgot' && !needs2fa && (
                  <label className="ui-label">
                    {mode === 'reset' ? 'Mật khẩu mới' : 'Mật khẩu'}
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        className="ui-field pr-12"
                        aria-invalid={!!fieldErrors.password}
                        value={password}
                        onChange={e => setPassword(e.target.value)}
                        placeholder="Ít nhất 8 ký tự"
                      />
                      <button
                        type="button"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-sonara-secondary hover:text-sonara-text"
                        aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                        onClick={() => setShowPassword(!showPassword)}
                      >
                        {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </div>
                    <InlineFieldError message={fieldErrors.password} />

                    {mode === 'signup' && password.length > 0 && (
                      <div className="mt-2 space-y-1">
                        <div className="h-1.5 w-full rounded-full bg-sonara-elevated overflow-hidden">
                          <div className={`h-full transition-all ${strength.color}`} style={{ width: `${strength.pct}%` }} />
                        </div>
                        <p className="text-[11px] text-sonara-secondary">Độ mạnh mật khẩu: <strong>{strength.label}</strong></p>
                      </div>
                    )}
                  </label>
                )}

                {mode === 'login' && needs2fa && (
                  <label className="ui-label">
                    Mã xác thực 2 lớp (6 số)
                    <input
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      autoComplete="one-time-code"
                      className="ui-field font-mono tracking-[0.25em] text-center"
                      aria-invalid={!!fieldErrors.otp}
                      value={otp}
                      onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      autoFocus
                    />
                    <InlineFieldError message={fieldErrors.otp} />
                    <button
                      type="button"
                      className="ui-text-link text-[12px] mt-1 self-start"
                      onClick={() => { setNeeds2fa(false); setOtp(''); setFormError(''); }}
                    >
                      Đổi tài khoản khác
                    </button>
                  </label>
                )}

                {mode === 'login' && (
                  <div className="flex justify-end">
                    <Link to="/forgot-password" className="ui-text-link text-[13px]">Quên mật khẩu?</Link>
                  </div>
                )}

                {mode === 'signup' && (
                  <div>
                    <label className="flex items-start gap-2.5 text-[12px] text-sonara-secondary leading-relaxed cursor-pointer">
                      <input
                        type="checkbox"
                        checked={agreedVoice}
                        onChange={e => setAgreedVoice(e.target.checked)}
                        className="accent-[#E5383B] mt-0.5 shrink-0 w-4 h-4"
                      />
                      <span>
                        Tôi đồng ý với <Link to="/legal/terms" className="underline text-sonara-text">Điều khoản sử dụng</Link> và{' '}
                        <Link to="/legal/privacy" className="underline text-sonara-text">Chính sách dữ liệu giọng nói</Link> (âm thanh Hum chỉ dùng để tìm bài hát, có thể tắt lưu bất cứ lúc nào).
                      </span>
                    </label>
                    <InlineFieldError message={fieldErrors.agreedVoice} />
                  </div>
                )}

                {formError && (
                  <div role="alert" className="ui-error">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    <span>{formError}</span>
                  </div>
                )}

                <button className="ui-button w-full" disabled={busy}>
                  {busy
                    ? 'Đang xử lý…'
                    : mode === 'login'
                    ? (needs2fa ? 'Xác nhận mã 2FA' : 'Đăng nhập')
                    : mode === 'signup'
                    ? 'Tạo tài khoản'
                    : mode === 'forgot'
                    ? 'Gửi email khôi phục'
                    : 'Cập nhật mật khẩu'}
                  <ArrowRight size={16} />
                </button>
              </form>
            </>
          )}

          <div className="mt-6 text-[13px] text-sonara-secondary">
            {mode === 'login' ? (
              <>Chưa có tài khoản? <Link className="ui-text-link" to="/signup">Đăng ký ngay</Link></>
            ) : (
              <Link className="ui-text-link" to="/login">Đã có tài khoản? Đăng nhập</Link>
            )}
          </div>

          <div className="ui-footer-links">
            <Link to="/">Nghe thử không cần đăng nhập</Link>
            <Link to="/help">Trợ giúp</Link>
            <Link to="/legal/privacy">Quyền riêng tư</Link>
          </div>
        </div>
      </section>
    </div>
  );
}

export function WelcomePage() {
  const signOut = useAppStore(s => s.signOut);
  const navigate = useNavigate();
  const signInDemo = useAppStore(s => s.signInDemo);

  const quick = (provider) => {
    signInDemo(`${provider} Listener`, `${provider.toLowerCase()}@sonara.vn`, { onboarding_completed: false });
    navigate('/onboarding', { replace: true });
  };

  return (
    <div className="ui-auth text-sonara-text">
      <div className="fixed top-4 right-4 z-20"><ThemeToggle /></div>

      {/* Left: Asymmetric offset album cover grid poster */}
      <aside className="ui-auth-art">
        <SonaraWordmark size="lg" />
        <div className="grid grid-cols-3 gap-3.5 max-w-md my-auto">
          {posterCovers.map((src, i) => (
            <div key={i} className={`aspect-square rounded-[6px] overflow-hidden border border-white/10 ${i % 2 === 1 ? 'translate-y-5' : '-translate-y-1'}`}>
              <img src={src} alt="" className="w-full h-full object-cover" />
            </div>
          ))}
        </div>
        <p className="text-[13px] text-[#A8A39B]">Sonara Việt Nam · Nền tảng nghe nhạc & nhận diện giai điệu</p>
      </aside>

      {/* Right: Quick login + tagline + guest preview */}
      <section className="ui-auth-body">
        <div className="space-y-6">
          <div className="lg:hidden"><SonaraWordmark size="md" /></div>

          <div className="space-y-2">
            <h1 className="text-[36px] font-bold tracking-[-0.03em] leading-[1.12]">
              Ngân nga một đoạn, tìm ra bài hát.
            </h1>
            <p className="text-[15px] text-sonara-secondary leading-relaxed">
              Khám phá kho nhạc Việt và quốc tế, tạo playlist cá nhân và tìm bài hát chỉ từ vài giây hát nhép.
            </p>
          </div>

          <div className="space-y-2.5">
            <Link to="/login" className="ui-button w-full">Đăng nhập bằng Email</Link>
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" onClick={() => quick('Google')} className="ui-button ui-button-secondary">Google</button>
              <button type="button" onClick={() => quick('Apple')} className="ui-button ui-button-secondary">Apple</button>
            </div>
            <Link to="/signup" className="ui-button ui-button-ghost w-full">Tạo tài khoản mới</Link>
          </div>

          <div className="pt-2 text-center">
            <Link to="/" onClick={signOut} className="ui-text-link justify-center">
              Nghe thử không cần đăng nhập <ArrowRight size={15} />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
