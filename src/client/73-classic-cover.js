  // The gradient sky and its light settings come from the PaperThink V1.1 cover.
  PR.CLASSIC_COVER_PERIODS = [
    { id: 'dawn', hour: 5, x: 16, y: 45, disc: 65, cloudY: 61, cloudHeight: 205, sun: .7, softness: 54,
      base: '#f4f5f6', sky: '#b9c6d0', mid: '#e5e6e8', horizon: '#f1e3d6', light: '#fff3e5', glow: '#efcfac', core: '#fff7ec', cloud: '#f5f5f5' },
    { id: 'morning', hour: 7, x: 23, y: 25, disc: 39, cloudY: 40, cloudHeight: 158, cloudTilt: 8,
      base: '#f5f9fc', sky: '#97c9ee', mid: '#c8e6f9', horizon: '#f0f8fc', light: '#fffef1', glow: '#f3faff', core: '#fffefb' },
    { id: 'noon', hour: 11, x: 66, y: 18, disc: 42, cloudY: 48, cloudHeight: 125, cloudOpacity: .47, brilliance: 1,
      base: '#f6f8fa', sky: '#8ec7ed', mid: '#c9e6f7', horizon: '#f7f6ec', light: '#fff9dc', glow: '#ffebac', core: '#fffdef' },
    { id: 'afternoon', hour: 13, x: 79, y: 33, disc: 47, cloudY: 57, cloudHeight: 132, cloudTilt: -6, cloudOpacity: .73,
      base: '#f4f7fb', sky: '#9fbed8', mid: '#d3e5f4', horizon: '#edf4f8', light: '#fff9e9', glow: '#fff0cf', core: '#fff9e8', cloud: '#f7fbff' },
    { id: 'dusk', hour: 17, x: 84, y: 54, disc: 70, cloudY: 66, cloudHeight: 132, cloudTilt: -3, cloudOpacity: .69, sunset: 1, softness: 61,
      base: '#f5f2ef', sky: '#a0aec6', mid: '#d5c9d2', horizon: '#f8d4b8', light: '#ffc28c', glow: '#f9a378', core: '#ffe4b6', cloud: '#bcb4bd' },
    { id: 'night', hour: 19, x: 81, y: 22, disc: 55, cloudY: 69, cloudHeight: 120, night: 1, sun: 0,
      base: '#131a27', sky: '#0c1323', mid: '#18263d', horizon: '#22334d', light: '#6584b2', glow: '#526e9b', core: '#dbe9fb', cloud: '#293c55' },
  ];

  PR.cssParts.push(`
.pr-cover-scenery.pr-classic-scenery{
  --pr-cover-cloud-color:var(--pr-cover-cloud);
  --pr-cover-glow-strength:calc(83% - 60% * var(--pr-cover-night));
  position:absolute;inset:0 0 auto;height:var(--pr-cover-stage-height);pointer-events:none;z-index:-2;overflow:hidden;
  mask-image:linear-gradient(to bottom,#000 74%,rgba(0,0,0,.93) 80%,rgba(0,0,0,.64) 86%,rgba(0,0,0,.22) 93%,transparent);
  background:
    radial-gradient(ellipse 52% 30% at var(--pr-cover-sun-x) var(--pr-cover-sun-y),
      color-mix(in srgb,var(--pr-cover-light) calc(var(--pr-cover-glow-strength) * var(--pr-cover-sun)),transparent),transparent),
    radial-gradient(ellipse 52% 30% at var(--pr-cover-moon-x) var(--pr-cover-moon-y),
      color-mix(in srgb,#6584b2 calc(23% * var(--pr-cover-moon)),transparent),transparent),
    linear-gradient(
      var(--pr-cover-sky),var(--pr-cover-mid) 47%,var(--pr-cover-horizon) 75%,
      var(--pr-cover-page) 100%);
}
.pr-classic-scenery .pr-cover-glow{
  position:absolute;translate:-50% -50%;
  width:clamp(260px,54vw,1160px);height:clamp(160px,44vh,640px);
}
.pr-classic-scenery .pr-cover-sun-glow{
  left:var(--pr-cover-sun-x);top:var(--pr-cover-sun-y);
  background:radial-gradient(ellipse closest-side,
    color-mix(in srgb,var(--pr-cover-glow) calc(57% * var(--pr-cover-sun)),transparent),transparent);
}
.pr-classic-scenery .pr-cover-moon-glow{
  left:var(--pr-cover-moon-x);top:var(--pr-cover-moon-y);
  background:radial-gradient(ellipse closest-side,rgba(163,197,250,calc(.46 * var(--pr-cover-moon))) 4%,
    rgba(77,124,211,calc(.18 * var(--pr-cover-moon))) 51%,transparent);
}
.pr-classic-scenery :is(.pr-cover-sun,.pr-cover-moon){
  position:absolute;translate:-50% -50%;aspect-ratio:1;border-radius:50%;
}
.pr-classic-scenery .pr-cover-sun{
  left:var(--pr-cover-sun-x);top:var(--pr-cover-sun-y);
  width:min(2 * var(--pr-cover-disc-size),max(58px,12vw));
  background:
    radial-gradient(circle closest-side,var(--pr-cover-disc) calc(var(--pr-cover-disc-softness) * .5),
      color-mix(in srgb,var(--pr-cover-disc) 16%,transparent) 54%,transparent 66%),
    radial-gradient(circle closest-side,color-mix(in srgb,var(--pr-cover-glow) calc(38% + 30% * var(--pr-cover-brilliance)),transparent),transparent);
  opacity:var(--pr-cover-sun);
}
.pr-classic-scenery .pr-cover-moon{
  left:var(--pr-cover-moon-x);top:var(--pr-cover-moon-y);
  width:min(var(--pr-cover-moon-size),max(32px,7vw));
  opacity:var(--pr-cover-moon);rotate:-23deg;
}
.pr-classic-scenery .pr-cover-moon::before,.pr-classic-scenery .pr-cover-moon::after{content:'';position:absolute;pointer-events:none}
.pr-classic-scenery .pr-cover-moon::before{
  inset:-155%;border-radius:50%;
  background:radial-gradient(circle closest-side,#d9eaff59 3%,#a7cdff2c 23%,#83b4ff11 53%,transparent 96%);
}
.pr-classic-scenery .pr-cover-moon::after{
  inset:0;border-radius:50%;filter:blur(.48px);
  background:radial-gradient(circle closest-side,#f4f8ff 60%,#dceaff 83%,#b5d4f9a6 92%,transparent 100%);
  mask-image:radial-gradient(ellipse 47% 48% at 32% 42%,transparent 91%,#000 105%);
}
.pr-classic-scenery .pr-classic-clouds{
  position:absolute;inset:var(--pr-cover-cloud-y) -18% auto;height:clamp(78px,var(--pr-cover-cloud-height),28vh);
  translate:0 -30%;rotate:var(--pr-cover-cloud-cast);opacity:var(--pr-cover-cloud-opacity);
  background:
    radial-gradient(ellipse 27% 13% at 23% 36%,var(--pr-cover-cloud-color),transparent),
    radial-gradient(ellipse 37% 21% at 16% 43%,var(--pr-cover-cloud-color),transparent),
    radial-gradient(ellipse 29% 11% at 32% 61%,var(--pr-cover-cloud-color),transparent),
    radial-gradient(ellipse 31% 17% at 80% 49%,var(--pr-cover-cloud-color),transparent),
    radial-gradient(ellipse 24% 21% at 93% 60%,var(--pr-cover-cloud-color),transparent);
}
.pr-classic-scenery .pr-cover-clouds-high{
  position:absolute;inset:22% -18% auto;height:clamp(90px,25vh,330px);
  rotate:calc(var(--pr-cover-cloud-cast) * -.55);
  opacity:calc(.5 - .14 * var(--pr-cover-night));
  background:
    radial-gradient(ellipse 26% 8% at 29% 32%,var(--pr-cover-cloud-color),transparent),
    radial-gradient(ellipse 17% 14% at 19% 43%,var(--pr-cover-cloud-color),transparent),
    radial-gradient(ellipse 24% 8% at 80% 21%,var(--pr-cover-cloud-color),transparent),
    radial-gradient(ellipse 29% 13% at 93% 37%,var(--pr-cover-cloud-color),transparent),
    radial-gradient(ellipse 20% 12% at 71% 61%,var(--pr-cover-cloud-color),transparent);
}
.pr-classic-scenery .pr-cover-wisps{
  position:absolute;inset:calc(var(--pr-cover-cloud-y) + 1%) -12% auto;
  height:clamp(45px,17vh,190px);rotate:calc(var(--pr-cover-cloud-cast) * .64);
  opacity:calc(var(--pr-cover-cloud-opacity) * .56);
  background:
    radial-gradient(ellipse 18% 11% at 50% 53%,var(--pr-cover-cloud-color),transparent),
    radial-gradient(ellipse 15% 18% at 43% 46%,var(--pr-cover-cloud-color),transparent),
    radial-gradient(ellipse 17% 9% at 60% 67%,var(--pr-cover-cloud-color),transparent);
}
.pr-cover-scenery.pr-classic-scenery::before{
  content:'';position:absolute;inset:68% 0 auto;height:19%;
  opacity:var(--pr-cover-sunset);
  background:radial-gradient(ellipse 65% 17% at var(--pr-cover-sun-x) 24%,#f9af817d,transparent),
    radial-gradient(ellipse 54% 21% at 66% 53%,#fff5e2a3,transparent);
}
.pr-cover-scenery.pr-classic-scenery::after{content:none}
@keyframes pr-cover-cloud-drift{
  from{transform:translate3d(-9%,calc(-1 * var(--pr-cloud-drift-y)),0)}
  to{transform:translate3d(9%,var(--pr-cloud-drift-y),0)}
}
@keyframes pr-cover-high-cloud-drift{
  from{transform:translate3d(8%,var(--pr-cloud-drift-y),0)}
  to{transform:translate3d(-8%,calc(-1 * var(--pr-cloud-drift-y)),0)}
}
@keyframes pr-cover-wisp-drift{
  from{transform:translate3d(-11%,calc(-1 * var(--pr-cloud-drift-y)),0)}
  to{transform:translate3d(11%,var(--pr-cloud-drift-y),0)}
}
@media (prefers-reduced-motion:no-preference){
  .pr-classic-scenery .pr-classic-clouds{
    --pr-cloud-drift-y:clamp(20px,5.8vh,84px);
    animation:pr-cover-cloud-drift 13s cubic-bezier(.36,.03,.64,.97) -6s infinite alternate;
  }
  .pr-classic-scenery .pr-cover-clouds-high{
    --pr-cloud-drift-y:clamp(16px,4.8vh,70px);
    animation:pr-cover-high-cloud-drift 16s cubic-bezier(.36,.03,.64,.97) -8s infinite alternate;
  }
  .pr-classic-scenery .pr-cover-wisps{
    --pr-cloud-drift-y:clamp(12px,3.4vh,48px);
    animation:pr-cover-wisp-drift 11s cubic-bezier(.36,.03,.64,.97) -5.5s infinite alternate;
  }
}
`);

