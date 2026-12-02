# Fonts

Served from here so the store does not depend on fonts.googleapis.com (SCRUM-118). The rules are in
`src/styles/fonts.css`. Only the latin and latin-ext parts are included; latin-ext has the Turkish
letters (ş, ğ, İ, ı).

| Font | Used for | License |
|---|---|---|
| Inter | body text | SIL Open Font License 1.1 |
| Inter Tight | headings | SIL Open Font License 1.1 |
| Anton | the home page's big heading | SIL Open Font License 1.1 |
| Italiana | the RALLY lettering | SIL Open Font License 1.1 |
| JetBrains Mono | numbers and codes | SIL Open Font License 1.1 |

The files are the ones Google Fonts serves for these families. To make them again, download the
Google Fonts stylesheet for the families above with a current browser's User-Agent and keep the
`latin` and `latin-ext` parts.
