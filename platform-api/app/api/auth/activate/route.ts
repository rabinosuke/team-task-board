import { setPassword } from "../password-request";

export function POST(request: Request) {
  return setPassword(request, "invite");
}
