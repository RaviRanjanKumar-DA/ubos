import { gtmId } from '@ubos/ui/google-tag';

/**
 * Google Tag Manager for the marketing pages (rendered only by the (site) layout). Google's own snippet, written into
 * the page's HTML so it starts before the page's JavaScript and Google's "test my website" check can find the
 * container id. Off when no container is set (NEXT_PUBLIC_GTM_ID) or the browser asks not to be tracked, the same rule
 * as our own visitor count (sendSiteHit). GoogleTagGuard keeps it from running on into sign-in or the app.
 */
export function GoogleTag() {
  const id = gtmId(process.env.NEXT_PUBLIC_GTM_ID); // only GTM-XXXXXXX passes, so it is safe inside the script
  if (!id) return null;
  const js = `(function(w,d,n){if(n.doNotTrack==='1'||n.globalPrivacyControl||w.ubosTag)return;w.ubosTag=1;`
    + `w.dataLayer=w.dataLayer||[];function gtag(){w.dataLayer.push(arguments);}gtag('js',new Date());`
    + `var s=d.createElement('script');s.async=true;s.src='https://www.googletagmanager.com/gtm.js?id=${id}';d.head.appendChild(s);})(window,document,navigator);`;
  return <script dangerouslySetInnerHTML={{ __html: js }} />;
}
