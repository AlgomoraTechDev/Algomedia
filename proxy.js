import { NextResponse } from "next/server";
import { updateSession } from "./lib/supabase/proxy";

export async function proxy(request) {
  const { response, user } = await updateSession(request);
  const path = request.nextUrl.pathname;

  if (!user && path.startsWith("/dashboard")) {
    return redirectWithCookies(response, new URL("/", request.url));
  }

  if (user && path === "/") {
    return redirectWithCookies(response, new URL("/dashboard", request.url));
  }

  return response;
}

function redirectWithCookies(response, url) {
  const redirectResponse = NextResponse.redirect(url);
  response.cookies.getAll().forEach((cookie) => {
    redirectResponse.cookies.set(cookie);
  });
  return redirectResponse;
}

export const config = {
  matcher: ["/", "/dashboard/:path*"],
};
