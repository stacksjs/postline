try {
  const forced = /[?&]splash=1(?:&|$)/.test(location.search)
  if (!matchMedia('(prefers-reduced-motion:reduce)').matches && (forced || (!navigator.webdriver && window.sessionStorage?.getItem('postline.splash.seen') !== '1')))
    document.documentElement.dataset.postlineSplash = '1'
}
catch {}
