type LoginInput = {
  companyId: string;
  employeeId: string;
  password: string;
};

export function sendLoginRequest(input: LoginInput, signal: AbortSignal): Promise<Response> {
  return fetch("/api/auth/login", {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
}