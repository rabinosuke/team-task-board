type LoginInput = {
  companyId: string;
  employeeId: string;
  password: string;
};

export function sendLoginRequest(input: LoginInput): Promise<Response> {
  return fetch("/api/auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
}