#!/usr/bin/env bash
set -euo pipefail
git init -q -b main
git config user.email eval@example.invalid
git config user.name eval
mkdir -p .claude docs src

cat > README.md <<'MD'
# Acme Forms

Build a form, put it on your website, and collect the answers. The free plan holds three forms.
The Pro plan adds payments and file uploads. Plans are on the pricing page.
MD
cat > docs/questions.md <<'MD'
# What people asked support last month

- how do I put a form on my site
- not getting emails when someone fills in the form
- how to stop spam submissions
- how much does it cost
- can I take payments
- download answers to excel
- make a question required
- show a field only if someone answers yes
- change button color
- invite my colleague
- my form says "This form is closed"
- cancel my subscription
MD
cat > .claude/docs.json <<'JSON'
{
  "product": "Acme Forms",
  "audience": "Owners of small websites who are not developers",
  "language": "English",
  "platform": "files",
  "helpCenter": { "dir": "docs", "media": "docs/images", "frontmatter": { "title": "title", "nav_title": "sidebar_label", "seo_description": "description" } },
  "inventory": "node src/inventory.mjs",
  "start": ["Open your form in [Acme Forms](https://app.acme.example/)."]
}
JSON
cat > src/inventory.mjs <<'JS'
const field = (label, settings) => ({ kind: 'field', id: label.toLowerCase().replaceAll(' ', '_'), label, settings });
const shared = ['Label', 'Required', 'Help text', 'Show only if'];
console.log(JSON.stringify({
  screens: ['Forms', 'Form editor', 'Share', 'Answers', 'Settings', 'Team', 'Billing'],
  settingsTabs: [
    { label: 'Notifications', settings: ['Send me an email', 'Send to', 'Email the person who answered', 'Subject', 'Message'] },
    { label: 'Spam', settings: ['Block spam', 'Show a captcha', 'Limit answers per person'] },
    { label: 'Appearance', settings: ['Button color', 'Font', 'Corners', 'Custom CSS'] },
    { label: 'Payments', settings: ['Connect Stripe', 'Currency', 'Test mode'], plan: 'Pro' },
    { label: 'Closing', settings: ['Close on a date', 'Close after a number of answers', 'Closed message'] },
  ],
  sharedFieldSettings: shared,
  fields: [
    field('Short text', ['Placeholder', 'Character limit']), field('Long text', ['Placeholder', 'Character limit']),
    field('Email', ['Placeholder']), field('Phone', ['Country']), field('Number', ['Smallest', 'Largest']),
    field('Date', ['Format']), field('Yes or no', []), field('Checkboxes', ['Choices']),
    field('Multiple choice', ['Choices', 'Add Other']), field('Dropdown', ['Choices']), field('Rating', ['Stars']),
    field('File upload', ['File types', 'Size limit']), field('Payment', ['Price']), field('Section title', []),
  ],
  share: ['Link', 'Embed code', 'QR code'],
  answers: ['Table', 'Filter', 'Export CSV', 'Delete'],
  team: ['Invite', 'Owner', 'Editor', 'Viewer'],
  billing: ['Plan', 'Invoices', 'Cancel subscription'],
}, null, 2));
JS
git add -A
git commit -qm "feat: add the form builder"
