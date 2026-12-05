"""Service pages: one page per service people search for, plus the /services/ hub.

Each page targets one search (for example "photographer in Ras Al Khaimah" or "event photography")
and uses only facts and prices that are on the pricing page. Packages come from data/pricing.json,
so a price change there updates these pages, llms.txt and the pricing page together.
"""
from build import ORG_LD, ORIGIN, e, ic, load, page, wa
from pages import T

PACKAGE_MSG = "Hi Nostrix, I'm interested in the %s package (%s). I'd like to discuss the scope, availability and next steps."

ALT = {
    'products': 'Product photography by Nostrix', 'automotive': 'Car photography by Nostrix',
    'real-estate': 'Real estate photography by Nostrix', 'modelling': 'Fashion photography by Nostrix',
    'events': 'Event photography by Nostrix', 'wedding': 'Wedding photography by Nostrix',
    'videography': 'Video by Nostrix',
}
PORTFOLIO_TAB = {'videography': 'videography'}

SERVICES = [
    {
        'slug': 'photography',
        'name': 'Photography',
        'blurb': 'Product, car, real estate, fashion and brand photography.',
        'title': 'Photographer in Ras Al Khaimah & the UAE | Nostrix',
        'desc': 'Product, car, real estate, fashion and brand photography in Ras Al Khaimah, Dubai and across the UAE. '
                'From AED 650, with a written quote before booking.',
        'h1': 'Photographer in Ras Al Khaimah',
        'lead': 'Product, car, real estate, fashion and brand photography for businesses and creators. '
                'On location or in a studio, in Ras Al Khaimah, Dubai and across the UAE.',
        'price': 'From AED 650', 'min': 650,
        'ask': "Hi Nostrix, I'd like a quote for a photography shoot.",
        'pricing': '/pricing/#creator',
        'sections': [
            ('Product photography', 'Product and e-commerce photos for online stores, menus and social media. '
                                    'Every photo is colour corrected. Advanced retouching is AED 35–60 per photo.'),
            ('Car photography', 'Exterior, interior and detail photos of cars, on the road or in a showroom.'),
            ('Real estate photography', 'Bright, wide photos of homes, apartments and shops for listings and ads.'),
            ('Fashion and model photography', 'Portraits, lookbooks and campaign photos for fashion brands, designers and creators.'),
        ],
        'packages': ['Creator Photo', 'Creator Hybrid', 'Custom Production'],
        'shots': ['products-01', 'automotive-02', 'real-estate-01', 'modelling-06', 'products-05', 'automotive-07'],
        'faq': [
            ('How much does a photographer cost in Ras Al Khaimah?',
             'Creator Photo is AED 650 for up to 2 hours with 10 edited photos. Event photography starts at AED 900. '
             'Custom shoots start at AED 1,490. Every booking starts with a written quote.'),
            ('Do you shoot in Dubai and Abu Dhabi?',
             'Yes. We work across the UAE. Travel from Ras Al Khaimah is one fixed fee per booking: '
             'Dubai AED 200, Sharjah AED 150, Abu Dhabi AED 300.'),
            ('Do you have a studio?',
             'We shoot on location or in a studio. Use your own studio, or we arrange one and quote it separately.'),
            ('Can I get the RAW files?', 'Yes. RAW photo files are an extra AED 250.'),
        ],
    },
    {
        'slug': 'event-coverage',
        'name': 'Event coverage',
        'blurb': 'Corporate events, pop-ups, launches, exhibitions and weddings.',
        'title': 'Event Photographer & Videographer in Ras Al Khaimah | Nostrix',
        'desc': 'Photo and video coverage for corporate events, launches, pop-ups, exhibitions and weddings '
                'in Ras Al Khaimah, Dubai and across the UAE. From AED 900.',
        'h1': 'Event photography and videography',
        'lead': 'Photo and video coverage for corporate events, launches, pop-ups, exhibitions, weddings and private celebrations. '
                'In Ras Al Khaimah, Dubai and across the UAE.',
        'price': 'From AED 900', 'min': 900,
        'ask': "Hi Nostrix, I'd like a quote for event coverage.",
        'pricing': '/pricing/#events',
        'sections': [
            ('Corporate events and conferences', 'Company events, conferences and seminars. Book a photographer, a videographer, or both.'),
            ('Pop-ups and activations', 'Fast, social-first coverage of pop-ups, stalls and brand activations. '
                                        'Pop-Up Video Pro includes a finished 30–45 second Reel.'),
            ('Launches, openings and exhibitions', 'Product launches, grand openings, exhibitions and trade shows, with photos and a highlight video.'),
            ('Weddings and private celebrations', 'Weddings, engagements, birthdays and graduations.'),
        ],
        'packages': ['Event Photo 2H', 'Event Video 2H', 'Event Duo 2H', 'Pop-Up Video Lite', 'Pop-Up Video Pro', 'Event Duo 4H'],
        'shots': ['events-05', 'events-08', 'wedding-01', 'events-07', 'wedding-04', 'events-09'],
        'faq': [
            ('How much does event photography cost?',
             'Event Photo 2H is AED 900 with 30–40 edited photos. 4 hours is AED 1,550 and up to 8 hours is AED 2,750. '
             'A photographer and a videographer together start at AED 1,750 for 2 hours.'),
            ('Do you cover pop-ups?',
             'Yes. Pop-Up Video Lite is AED 750 for 2 hours of capture. '
             'Pop-Up Video Pro is AED 1,150 and includes a 30–45 second edited Reel.'),
            ('How fast do we get the files?',
             'On the delivery date agreed in your quote. 24-hour delivery is available for an extra 30%.'),
            ('Do you cover events in Dubai?',
             'Yes. Travel from Ras Al Khaimah is one fixed fee per booking: '
             'Dubai AED 200, Sharjah AED 150, Abu Dhabi AED 300, Al Ain AED 350.'),
        ],
    },
    {
        'slug': 'videography',
        'name': 'Video and Reels',
        'blurb': 'Reels, promo videos, event highlights and car videos.',
        'title': 'Videographer in Ras Al Khaimah: Reels & Brand Videos | Nostrix',
        'desc': 'Reels, promo videos, event highlights and car videos in Ras Al Khaimah, Dubai and across the UAE. '
                'From AED 650, with a written quote before booking.',
        'h1': 'Videographer in Ras Al Khaimah',
        'lead': 'Reels, promo videos, event highlights and brand films for businesses and creators. '
                'In Ras Al Khaimah, Dubai and across the UAE.',
        'price': 'From AED 650', 'min': 650,
        'ask': "Hi Nostrix, I'd like a quote for a video.",
        'pricing': '/pricing/#creator',
        'sections': [
            ('Reels and social videos', 'Vertical videos for Instagram and TikTok, edited with music and text. An extra Reel is AED 250.'),
            ('Promo and brand videos', 'Short videos about your product, service or business, with colour grade, music and titles.'),
            ('Event highlights', '30 to 90 second highlight videos of your event, plus vertical cuts for social media.'),
            ('Car videos', 'Road, detail and campaign videos of cars.'),
        ],
        'packages': ['Creator Video Lite', 'Creator Hybrid Plus', 'Pop-Up Video Pro', 'Event Video 2H', 'Event Video 4H', 'Business Content'],
        'shots': ['video-01', 'video-05', 'video-03', 'video-06'],
        'faq': [
            ('How much does a videographer cost?',
             'Creator Video Lite is AED 650 for up to 2 hours of capture. Event Video 2H is AED 1,100 with a 30–45 second highlight. '
             'Creator Hybrid Plus is AED 1,050 with 15 photos and an edited Reel.'),
            ('Is editing included?',
             'Yes, in most packages. Creator Video Lite and Pop-Up Video Lite deliver organised clips without advanced editing.'),
            ('Can I get the raw footage?', 'Yes. RAW video footage starts at an extra AED 500.'),
            ('Do you make Reels every month?',
             'Yes. Business Content is AED 2,490 a month with 2 shoots, 30 photos and 4 edited Reels.'),
        ],
    },
    {
        'slug': 'social-media',
        'name': 'Social media',
        'blurb': 'Content plans, designed posts, Reels, captions and scheduling.',
        'title': 'Social Media Management in Ras Al Khaimah & the UAE | Nostrix',
        'desc': 'Monthly content plans, designed posts, Reels, captions and scheduling for businesses in Ras Al Khaimah '
                'and the UAE. From AED 1,490 a month.',
        'h1': 'Social media management',
        'lead': 'Content plans, designed posts, Reels, captions and scheduling for businesses in Ras Al Khaimah and across the UAE.',
        'price': 'From AED 1,490 / month', 'min': 1490,
        'ask': "Hi Nostrix, I'd like a quote for social media management.",
        'pricing': '/pricing/#marketing',
        'sections': [
            ('Monthly content plan', 'Content pillars, a monthly calendar, designed posts and captions.'),
            ('Photos and Reels every month', 'Creator Monthly and Business Content add new photos and Reels each month.'),
            ('Launch campaigns', 'A 30-day plan and launch posts for a new business, product, menu or location.'),
            ('Reporting', 'A monthly performance summary, with detailed reports and strategy reviews on larger plans.'),
        ],
        'packages': ['Social Foundation', 'Social Growth', 'Brand Presence', 'Launch Campaign Setup', 'Creator Monthly', 'Business Content'],
        'shots': [],
        'faq': [
            ('How much does social media management cost?',
             'Social Foundation is AED 1,490 a month for 1 platform and 8 designed posts. Social Growth is AED 2,790 for up to 2 platforms. '
             'Brand Presence is AED 4,490 for up to 3 platforms with community management.'),
            ('Do you also shoot the content?',
             'Yes. Add a photo or video package, or choose Business Content: 2 shoots, 30 photos and 4 Reels a month for AED 2,490.'),
            ('Is ad spend included?', 'No. Paid ad spend and other media costs are always separate.'),
            ('Is there a minimum period?',
             'Creator Monthly and Business Content have a 3-month commitment. All retainers are prepaid monthly.'),
        ],
    },
    {
        'slug': 'branding',
        'name': 'Branding',
        'blurb': 'Logo design, colours, typography and brand guidelines.',
        'title': 'Logo & Brand Identity Design in Ras Al Khaimah | Nostrix',
        'desc': 'Logo design, colour palettes, typography and brand guidelines for new and growing businesses '
                'in Ras Al Khaimah and the UAE. From AED 1,490.',
        'h1': 'Logo and brand identity design',
        'lead': 'Logos, colours, typography and brand guidelines for new and growing businesses in Ras Al Khaimah and across the UAE.',
        'price': 'From AED 1,490', 'min': 1490,
        'ask': "Hi Nostrix, I'd like a quote for branding.",
        'pricing': '/pricing/#branding',
        'sections': [
            ('New brands', 'A primary logo, an alternate mark, colours, typography and a brand guide.'),
            ('Full brand systems', 'A complete logo suite, graphic system, social templates and detailed guidelines.'),
            ('Brand refresh', 'Sharpen an existing logo, colours and social look without starting from zero.'),
            ('Extras', 'Naming, packaging concepts, social templates, and menus, signage or stationery at AED 180 each.'),
        ],
        'packages': ['Identity Essential', 'Brand System', 'Complete Visual Identity', 'Brand Refresh', 'Custom Brand Build'],
        'shots': [],
        'faq': [
            ('How much does a logo design cost?',
             'Identity Essential is AED 1,490 and includes a primary logo, an alternate mark, colours, typography '
             'and an 8–10 page brand guide. Brand System is AED 2,990.'),
            ('How many revisions are included?',
             'Identity Essential includes 2 revision rounds. Brand System and Complete Visual Identity include 3.'),
            ('What files do I get?', 'Final files for digital and print.'),
            ('Can you also launch the brand?',
             'Yes. Launch 360 combines branding, a 30-day launch plan and a content shoot, from AED 7,900.'),
        ],
    },
]

AREAS = ['Ras Al Khaimah', 'Umm Al Quwain', 'Ajman', 'Sharjah', 'Dubai', 'Abu Dhabi', 'Al Ain']


def all_cards():
    p = load('pricing.json')
    cards = [c for st in p['production']['subtabs'] for c in st['cards']] + p['marketing']['cards'] + p['branding']['cards']
    return {c['name']: c for c in cards}


def price_text(c):
    return c['data_price'] or (c['price'] + (' ' + c['unit'] if c['unit'] else ''))


def scard(c):
    """A package card like the pricing page's, with a WhatsApp link instead of the order sheet."""
    kind = 'btn-primary' if c['featured'] else 'btn-ghost'
    top = '<span class="pcard-kicker">%s</span>' % e(c['kicker'])
    if c['badge']:
        top += '<span class="badge">%s</span>' % e(c['badge'])
    out = ['<article class="pcard%s">' % (' is-featured' if c['featured'] else ''), '<div class="pcard-top">%s</div>' % top,
           '<h3 class="pcard-name">%s</h3>' % e(c['name']),
           '<p class="pcard-price"><strong>%s</strong>%s</p>' % (e(c['price']), ' <span>%s</span>' % e(c['unit']) if c['unit'] else '')]
    if c['desc']:
        out.append('<p class="pcard-desc">%s</p>' % e(c['desc']))
    out.append('<ul class="pcard-list">%s</ul>' % ''.join('<li>%s<span>%s</span></li>' % (ic('check'), e(f)) for f in c['features']))
    msg = PACKAGE_MSG % (c['package'] or c['name'], price_text(c))
    out.append('<a class="btn %s btn-block" href="%s" target="_blank" rel="noopener noreferrer">%sBook on WhatsApp</a>'
               % (kind, e(wa(msg)), ic('whatsapp')))
    out.append('</article>')
    return '\n'.join(out)


def shots_html(names):
    if not names:
        return ''
    items = {it['name']: it for it in load('portfolio.json')}
    cells = []
    for n in names:
        it = items[n]
        tab = PORTFOLIO_TAB.get(it['cat'], it['cat'])
        play = '<span class="g-play">%s</span>' % ic('play') if it['video'] else ''
        cells.append('<a class="svc-shot" href="/portfolio/#%s"><img src="%s%s.webp" width="%d" height="%d" alt="%s" loading="lazy" decoding="async">%s</a>'
                     % (tab, T, n, it['tw'], it['th'], e(ALT[it['cat']]), play))
    return '<section class="wrap svc-shots" aria-label="Examples of our work">%s</section>' % ''.join(cells)


def faq_html(faq):
    return '\n'.join('<details%s><summary>%s<i aria-hidden="true"></i></summary><p class="faq-a">%s</p></details>'
                     % (' open' if i == 0 else '', e(q), e(a)) for i, (q, a) in enumerate(faq))


def ld_for(s):
    url = '%s/services/%s/' % (ORIGIN, s['slug'])
    service = {
        '@context': 'https://schema.org', '@type': 'Service', 'name': s['h1'], 'serviceType': s['name'], 'url': url,
        'description': s['desc'], 'provider': {'@id': ORG_LD['@id']},
        'areaServed': [{'@type': 'City', 'name': a} for a in AREAS] + [{'@type': 'Country', 'name': 'United Arab Emirates'}],
        'offers': {'@type': 'Offer', 'url': url, 'priceSpecification': {
            '@type': 'PriceSpecification', 'minPrice': s['min'], 'priceCurrency': 'AED'}},
    }
    faq = {'@context': 'https://schema.org', '@type': 'FAQPage', 'mainEntity': [
        {'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': a}} for q, a in s['faq']]}
    crumbs = {'@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
        {'@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': ORIGIN + '/'},
        {'@type': 'ListItem', 'position': 2, 'name': 'Services', 'item': ORIGIN + '/services/'},
        {'@type': 'ListItem', 'position': 3, 'name': s['name'], 'item': url}]}
    return [ORG_LD, service, faq, crumbs]


def service_page(s, cards):
    others = ''.join('<a class="chip" href="/services/%s/">%s</a>' % (o['slug'], e(o['name'])) for o in SERVICES if o is not s)
    sections = ''.join('<div class="svc-item" data-reveal><h2 class="h3">%s</h2><p>%s</p></div>' % (e(h), e(p)) for h, p in s['sections'])
    body = '''
<section class="page-hero">
<div class="wrap">
<a class="eyebrow" href="/services/">Services</a>
<h1 class="h1">''' + e(s['h1']) + '''</h1>
<p class="lead">''' + e(s['lead']) + '''</p>
<p class="svc-from">''' + e(s['price']) + '''</p>
<div class="btn-row">
<a class="btn btn-wa" href="''' + e(wa(s['ask'])) + '''" target="_blank" rel="noopener noreferrer">''' + ic('whatsapp') + '''Get a quote on WhatsApp</a>
<a class="btn btn-ghost" href="''' + s['pricing'] + '''">See prices</a>
</div>
</div>
</section>
''' + shots_html(s['shots']) + '''
<section class="section">
<div class="wrap">
<div class="svc-grid">''' + sections + '''</div>
</div>
</section>

<section class="section section-tint">
<div class="wrap">
<div class="head" data-reveal>
<h2 class="h2">Packages</h2>
<p class="lead">Prices in AED. The final price is confirmed in a written quote before booking.</p>
</div>
<div class="pgrid">
''' + '\n'.join(scard(cards[n]) for n in s['packages']) + '''
</div>
<p class="svc-all"><a class="link" href="''' + s['pricing'] + '''">See all prices''' + ic('chev-r') + '''</a></p>
</div>
</section>

<section class="section">
<div class="wrap-narrow">
<div class="head" data-reveal>
<h2 class="h2">Questions</h2>
</div>
<div class="faq" data-reveal>
''' + faq_html(s['faq']) + '''
</div>
</div>
</section>

<section class="section section-tint">
<div class="wrap">
<div class="band" data-reveal>
<h2 class="h2">Start a project.</h2>
<p class="lead">Tell us what you need. Send it on WhatsApp or submit it to our team.</p>
<div class="btn-row">
<a class="btn btn-primary" href="/#contact">Start a project</a>
<a class="btn btn-wa" href="''' + e(wa(s['ask'])) + '''" target="_blank" rel="noopener noreferrer">''' + ic('whatsapp') + '''WhatsApp</a>
</div>
<nav class="svc-more" aria-label="More services">''' + others + '''</nav>
</div>
</div>
</section>
'''
    return page('services/%s/index.html' % s['slug'], s['title'], s['desc'], body, css=['pages'], ld=ld_for(s))


def hub():
    tiles = ''.join(
        '<a class="svc-card" href="/services/%s/" data-reveal style="--d:%d"><h2 class="h3">%s</h2><p>%s</p>'
        '<span class="svc-card-foot"><span>%s</span><span class="link">View%s</span></span></a>'
        % (s['slug'], i % 3, e(s['name']), e(s['blurb']), e(s['price']), ic('chev-r')) for i, s in enumerate(SERVICES))
    tiles += ('<a class="svc-card" href="/pricing/#launch" data-reveal style="--d:2"><h2 class="h3">Launch 360</h2>'
              '<p>Brand, launch plan and first content in one project.</p>'
              '<span class="svc-card-foot"><span>From AED 7,900</span><span class="link">View%s</span></span></a>' % ic('chev-r'))
    body = '''
<section class="page-hero">
<div class="wrap">
<p class="eyebrow">Services</p>
<h1 class="h1">What we do.</h1>
<p class="lead">Photography, video, event coverage, social media and branding. Based in Ras Al Khaimah, working across the UAE.</p>
</div>
</section>
<section class="wrap" style="padding-block-end:var(--section)">
<div class="svc-cards">''' + tiles + '''</div>
</section>
'''
    crumbs = {'@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
        {'@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': ORIGIN + '/'},
        {'@type': 'ListItem', 'position': 2, 'name': 'Services', 'item': ORIGIN + '/services/'}]}
    return page('services/index.html', 'Photography, Video & Marketing Services in the UAE | Nostrix',
                'Photography, videography, event and pop-up coverage, social media management and branding '
                'from Ras Al Khaimah, across the UAE.', body, css=['pages'], ld=[ORG_LD, crumbs])


def build():
    cards = all_cards()
    missing = [n for s in SERVICES for n in s['packages'] if n not in cards]
    if missing:
        raise SystemExit('services.py names packages that are not in pricing.json: %s' % ', '.join(missing))
    out = {'services/index.html': hub()}
    for s in SERVICES:
        out['services/%s/index.html' % s['slug']] = service_page(s, cards)
    return out
