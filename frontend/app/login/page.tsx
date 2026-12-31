import LoginForm from "./login-form";
import PasswordSetNotice from "./password-set-notice";

export default function LoginPage() {
  return (
    <main className="mx-auto max-w-sm px-6 py-12">
      <h1 className="mb-6 text-2xl font-bold">社員ログイン</h1>
      <PasswordSetNotice />
      <LoginForm />
    </main>
  );
}
