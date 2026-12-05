"""Writes llms.txt: a plain-text summary of Nostrix for AI assistants (format: https://llmstxt.org).

Everything comes from the same data as the pages (pricing.json, the home page questions and the
service pages), so prices and services stay in step when the site is rebuilt.
The file is not linked from the site, and _headers marks it noindex so it does not show up
as a search result in place of the real pages.
"""
import os

from build import EMAIL, IG, ORIGIN, PHONE, SITE, TT, WA, load
from pages import FAQ
from services import AREAS, SERVICES


def clean(s):
    return s.rstrip('.')


def card_line(c):
    price = c['price'] + (' ' + c['unit'] if c['unit'] else '')
    parts = [c['desc']] if c['desc'] else []
    parts.append('; '.join(c['features']) + '.')
    return '- %s: %s. %s' % (c['name'], price, ' '.join(parts))


def build():
    p = load('pricing.json')
    fees = dict(next(r['rows'] for r in p['rates']['cards'] if 'Travel' in r['title']))
    addons = next(r['rows'] for r in p['rates']['cards'] if 'Add' in r['title'])

    L = []
    add = L.append
    add('# Nostrix Marketing Services')
    add('')
    add('> Nostrix is a creative production and marketing team based in Ras Al Khaimah, United Arab Emirates. '
        'It offers photography, videography and Reels, event and pop-up coverage, monthly social media content '
        'and management, and logo and brand identity design for businesses, creators and events across the UAE. '
        'Prices are published in UAE dirhams (AED), and every booking starts with a written quote.')
    add('')
    add('Arabic name: نوستريكس. The website is in English and Arabic. '
        'Nostrix shoots on location or in a studio, in Ras Al Khaimah and across the UAE, including Dubai, Sharjah and Abu Dhabi.')
    add('')
    add('**Contact**')
    add('')
    add('- WhatsApp and phone: %s (https://wa.me/%s)' % (PHONE, WA))
    add('- Email: %s' % EMAIL)
    add('- Office: AURAK (American University of Ras Al Khaimah), Building H, Office 15, Ras Al Khaimah, UAE')
    add('- Instagram: %s' % IG)
    add('- TikTok: %s' % TT)
    add('- Free 15-minute call to choose the right mix of photo, video and content: book on WhatsApp.')
    add('- Send a project brief: %s/#contact' % ORIGIN)
    add('')
    add('**How booking works**')
    add('')
    add('1. Send a brief on the website or on WhatsApp.')
    add('2. Nostrix confirms scope, deliverables, timeline and price in a written quote.')
    add('3. A 50% deposit books the date. There is no online payment on the website.')
    add('4. Edited files are delivered on the agreed date. 24-hour delivery costs an extra 30%.')
    add('')
    add('One revision round is included unless a package says otherwise. Monthly retainers are prepaid. '
        'Travel outside Ras Al Khaimah, venue permits, studio hire, rentals, ad spend and other third-party costs are quoted separately. '
        'First bookings made through the website get 15% off eligible add-ons (not package prices, travel or third-party costs).')
    add('')
    add('**Travel fee per booking (from Ras Al Khaimah)**')
    add('')
    for area in AREAS:
        if area in fees:
            add('- %s: %s' % (area, fees[area]))
    add('')
    add('**Prices in AED**')
    add('')
    for st in p['production']['subtabs']:
        add('Production, %s:' % st['label'])
        add('')
        for c in st['cards']:
            add(card_line(c))
        add('')
    for key, label in (('marketing', 'Marketing and social media'), ('branding', 'Branding and visual identity')):
        add('%s:' % label)
        add('')
        for c in p[key]['cards']:
            add(card_line(c))
        add('')
    add('Launch 360 (%s): %s' % (p['launch']['price'], clean(p['launch']['copy'])) + '. Includes ' + '; '.join(
        '%s: %s' % (col['title'], ', '.join(col['items'])) for col in p['launch']['columns']) + '.')
    add('')
    add('Add-ons:')
    add('')
    for name, price in addons:
        add('- %s: %s' % (name, price))
    add('')
    add('**Common questions**')
    add('')
    for q, a in FAQ:
        add('- %s %s' % (q, a))
    add('')
    add('## Services')
    add('')
    for s in SERVICES:
        add('- [%s](%s/services/%s/): %s %s.' % (s['h1'], ORIGIN, s['slug'], s['blurb'], s['price']))
    add('- [Launch 360](%s/pricing/#launch): brand identity, a 30-day launch plan and a first content shoot in one project. %s.'
        % (ORIGIN, p['launch']['price']))
    add('')
    add('## Pages')
    add('')
    add('- [Home](%s/): services, recent work, Instagram and TikTok posts, process, client reviews, questions and the project brief form' % ORIGIN)
    add('- [Services](%s/services/): all services with starting prices' % ORIGIN)
    add('- [Pricing](%s/pricing/): every package, travel fees, add-ons and an estimate builder' % ORIGIN)
    add('- [Portfolio](%s/portfolio/): photos and videos in fashion and modelling, events, weddings, automotive, products and real estate' % ORIGIN)
    add('- [Leave a review](%s/review/): clients rate their project; reviews appear on the home page' % ORIGIN)
    add('')
    add('## Optional')
    add('')
    add('- [Privacy Policy](%s/privacy/)' % ORIGIN)
    add('- [Terms & Conditions](%s/terms/)' % ORIGIN)
    text = '\n'.join(L).rstrip() + '\n'
    with open(os.path.join(SITE, 'llms.txt'), 'w', encoding='utf-8') as f:
        f.write(text)
    return text
