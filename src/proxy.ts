import { NextResponse, type NextRequest } from "next/server";

const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

/**
 * There is no sign-in, so this is what keeps the app private: it only answers on this computer,
 * and another website open in the browser can't send it requests.
 */
export function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  const origin = request.headers.get("origin");
  const fromElsewhere = origin !== null && origin !== `http://${host}`;
  if (!LOCAL.test(host) || (fromElsewhere && !["GET", "HEAD"].includes(request.method))) {
    return new NextResponse("Coach only runs on this computer.", { status: 403 });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
