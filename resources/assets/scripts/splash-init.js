try {
  const forced = /[?&]splash=1(?:&|$)/.test(location.search)
  const nativeIos = Boolean(window.craft) && /(iPhone|iPad|iPod)/i.test(navigator.userAgent || '')
  if (!matchMedia('(prefers-reduced-motion:reduce)').matches && (forced || (!nativeIos && !navigator.webdriver && window.sessionStorage?.getItem('postline.splash.seen') !== '1')))
    document.documentElement.dataset.postlineSplash = '1'
}
catch {}
