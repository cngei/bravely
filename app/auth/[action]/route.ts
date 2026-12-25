import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { DEV_SIGNED_OUT, devActorEnabled } from '@/lib/dev-actor';
import { appUrl, authError, beginLogin, checkOrigin, finishLogin, logout } from '@/lib/auth';
export const runtime = 'nodejs';
export async function GET(request: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await params;
    // Locally with BRAVELY_DEV_ACTOR, «Accedi» brings the dev actor back instead of going to
    // Keycloak; see DEV_SIGNED_OUT.
    if (action === 'login' && devActorEnabled()) {
      (await cookies()).delete(DEV_SIGNED_OUT);
      return NextResponse.redirect(appUrl());
    }
    if (action === 'login') return NextResponse.redirect(await beginLogin());
    if (action === 'callback') {
      const url = new URL('/auth/callback', appUrl());
      url.search = new URL(request.url).search;
      await finishLogin(url);
      return NextResponse.redirect(appUrl());
    }
    return new Response(null, { status: 404 });
  } catch (e) {
    return authError(e);
  }
}
export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    checkOrigin(request);
    if ((await params).action !== 'logout') return new Response(null, { status: 404 });
    await logout();
    // Locally the dev actor would sign straight back in; this cookie makes it step aside.
    if (devActorEnabled())
      (await cookies()).set(DEV_SIGNED_OUT, '1', { httpOnly: true, sameSite: 'lax', path: '/' });
    return NextResponse.redirect(appUrl(), 303);
  } catch (e) {
    return authError(e);
  }
}
