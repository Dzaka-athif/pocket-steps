import math,sys
# Rows of hills, far to near. Each hides what's behind it.
W=1024
rows=[ # base y, height, peak x, width, stroke, second hill (height,x,width)
 (470, 215, 600, 150, 15, (60,190,140)),
 (585, 250, 520, 165, 20, (70,930,150)),
 (715, 200, 400, 180, 26, (110,850,170)),
 (865, 120, 640, 210, 33, (60,120,170)),
]
def y(r,x):
    b,h,px,w,_,(h2,x2,w2)=r
    return b-h*math.exp(-((x-px)/w)**2)-h2*math.exp(-((x-x2)/w2)**2)
def path(r):
    return 'M'+' L'.join(f'{x},{y(r,x):.1f}' for x in range(-60,W+61,8))
def svg(kind):
    top=min(y(r,x) for r in rows for x in range(0,W,8))
    mono=kind=='tinted'
    stops=[('#ff6a42',0),('#ffb08a',.16),('#f4f6ff',.34),('#8fa6ff',.6),('#2f57ff',1)] if not mono else [('#ffffff',0),('#ffffff',.4),('#8a8a8a',1)]
    g=''.join(f'<stop offset="{o}" stop-color="{c}"/>' for c,o in stops)
    bg={'light':('#0b1450','#1a3df0','#050712'),'dark':('#050712','#12268f','#050712'),'tinted':('#000','#1c1c1c','#000')}[kind]
    o=[f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}">']
    o.append(f'<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{bg[0]}"/><stop offset=".47" stop-color="{bg[1]}"/><stop offset=".62" stop-color="{bg[2]}"/><stop offset="1" stop-color="{bg[2]}"/></linearGradient>')
    o.append('<radialGradient id="sun" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ff8a5c" stop-opacity=".95"/><stop offset=".45" stop-color="#ff6a42" stop-opacity=".4"/><stop offset="1" stop-color="#ff6a42" stop-opacity="0"/></radialGradient>')
    for i,r in enumerate(rows):
        lo=min(y(r,x) for x in range(0,W,8)); o.append(f'<linearGradient id="l{i}" gradientUnits="userSpaceOnUse" x1="0" y1="{lo:.0f}" x2="0" y2="{r[0]+10}">{g}</linearGradient>')
    o.append('</defs>')
    o.append(f'<rect width="{W}" height="{W}" fill="url(#sky)"/>')
    if not mono: o.append(f'<ellipse cx="590" cy="400" rx="520" ry="330" fill="url(#sun)" opacity="{.95 if kind=="light" else .6}"/>')
    ground='#000' if mono else '#050712'
    for i,r in enumerate(rows):
        d=path(r)
        o.append(f'<path d="{d} L{W+60},{W+60} L-60,{W+60} Z" fill="{ground}"/>')
        o.append(f'<path d="{d}" fill="none" stroke="url(#l{i})" stroke-width="{r[4]}" stroke-linejoin="round"/>')
    o.append('</svg>'); return ''.join(o)
out=sys.argv[1]
for k in ('light','dark','tinted'): open(f'{out}/{k}.svg','w').write(svg(k))
