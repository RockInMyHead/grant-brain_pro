function esc(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function button(href, label) {
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;">' +
    '<tr><td align="center" bgcolor="#2456ff" style="border-radius:14px;background:#2456ff;">' +
    '<a href="' +
    esc(href) +
    '" style="display:inline-block;padding:15px 28px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:14px;">' +
    esc(label) +
    '</a></td></tr></table>'
  )
}

function step(num, title, text) {
  return (
    '<tr>' +
    '<td style="padding:0 0 10px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f7ff;border-radius:16px;">' +
    '<tr>' +
    '<td width="56" valign="top" style="padding:16px 0 16px 16px;">' +
    '<div style="width:32px;height:32px;border-radius:16px;background:#2456ff;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:32px;font-weight:700;text-align:center;">' +
    num +
    '</div></td>' +
    '<td valign="top" style="padding:16px 18px 16px 8px;">' +
    '<p style="margin:0 0 4px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:22px;font-weight:700;color:#0a1026;">' +
    esc(title) +
    '</p>' +
    '<p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#5b6780;">' +
    esc(text) +
    '</p></td></tr></table></td></tr>'
  )
}

export function renderEmail({
  origin = 'https://grantbrain.ru',
  icon,
  sky,
  preheader,
  kicker,
  documentTitle,
  title,
  lead,
  ctaHref,
  ctaLabel,
  note,
  showSteps = true,
} = {}) {
  const iconSrc = icon || origin.replace(/\/$/, '') + '/brand/icon.png'
  const skySrc = sky || origin.replace(/\/$/, '') + '/brand/sky.jpg'
  const home = origin.replace(/\/$/, '')
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${esc(documentTitle || kicker)}</title>
  <style>
    @media only screen and (max-width: 620px) {
      .gb-pad { padding-left: 20px !important; padding-right: 20px !important; }
      .gb-title { font-size: 28px !important; line-height: 34px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#eef3fb;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#eef3fb" style="background:#eef3fb;">
    <tr>
      <td align="center" style="padding:28px 12px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:24px;overflow:hidden;">
          <tr>
            <td style="padding:22px 28px 16px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="padding-right:10px;">
                    <img src="${esc(iconSrc)}" width="36" height="36" alt="" style="display:block;border:0;width:36px;height:36px;">
                  </td>
                  <td valign="middle" style="font-family:Arial,Helvetica,sans-serif;font-size:22px;line-height:28px;font-weight:700;letter-spacing:-0.04em;color:#0a1026;">
                    Grantbrain
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td>
              <img src="${esc(skySrc)}" width="600" alt="" style="display:block;border:0;width:100%;max-width:600px;height:auto;">
            </td>
          </tr>
          <tr>
            <td class="gb-pad" style="padding:32px 32px 8px;text-align:center;">
              <p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:16px;letter-spacing:0.12em;text-transform:uppercase;color:#2456ff;font-weight:700;">${esc(kicker)}</p>
              <h1 class="gb-title" style="margin:0 0 14px;font-family:Georgia,'Times New Roman',serif;font-size:34px;line-height:40px;font-weight:700;color:#0a1026;">${title}</h1>
              <p style="margin:0 auto 26px;max-width:460px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#3d4a63;">${esc(lead)}</p>
              ${button(ctaHref, ctaLabel)}
              ${
                note
                  ? '<p style="margin:18px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:19px;color:#7a869c;">' +
                    esc(note) +
                    '</p>'
                  : ''
              }
            </td>
          </tr>
          ${
            showSteps
              ? `<tr>
            <td style="padding:28px 20px 8px;">
              <p style="margin:0 8px 12px;font-family:Arial,Helvetica,sans-serif;font-size:18px;line-height:24px;font-weight:700;color:#0a1026;text-align:center;">Как получить поддержку</p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  ${step('1', 'Найдите программу', 'Выберите регион и вид поддержки. Сохраните подходящие варианты в избранное.')}
                  ${step('2', 'Сверьте условия', 'Откройте сайт организатора и проверьте сроки, требования и список документов.')}
                  ${step('3', 'Отправьте документы организатору', 'Используйте способ подачи, указанный в объявлении об отборе.')}
              </table>
            </td>
          </tr>`
              : ''
          }
          <tr>
            <td class="gb-pad" style="padding:28px 32px 32px;text-align:center;">
              <p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;">
                <a href="${esc(home)}" style="color:#2456ff;text-decoration:none;font-weight:700;">grantbrain.ru</a>
              </p>
              <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#8b95a8;">
                Каталог грантов, субсидий, займов и акселераторов для бизнеса.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}

export function mailingLetter(options = {}) {
  const origin = (options.origin || 'https://grantbrain.ru').replace(/\/$/, '')
  return renderEmail({
    origin,
    icon: options.icon,
    sky: options.sky,
    preheader: 'Гранты, субсидии, займы и акселераторы для вашего проекта — в одном каталоге.',
    kicker: 'Каталог мер поддержки',
    documentTitle: 'Финансирование для бизнеса — Grantbrain',
    title: 'Финансирование<br><span style="font-style:italic;font-weight:400;color:#2456ff;">для бизнеса</span>',
    lead: 'Найдите гранты, субсидии, займы и акселераторы для своего проекта. Grantbrain собирает актуальные программы по регионам России.',
    ctaHref: origin + '/#/catalog',
    ctaLabel: 'Открыть каталог',
    note: 'Сохраните подходящие программы в избранное и вернитесь к ним в любой момент.',
    showSteps: true,
  })
}

export function verificationLetter({ origin = 'https://grantbrain.ru', link, icon, sky } = {}) {
  return renderEmail({
    origin,
    icon,
    sky,
    preheader: 'Подтвердите почту, чтобы завершить регистрацию на Grantbrain.',
    kicker: 'Регистрация',
    documentTitle: 'Подтвердите почту на Grantbrain',
    title: 'Подтвердите<br><span style="font-style:italic;font-weight:400;color:#2456ff;">почту</span>',
    lead: 'Подтвердите адрес, чтобы сохранять программы в избранном и открывать их с любого устройства.',
    ctaHref: link,
    ctaLabel: 'Подтвердить почту',
    note: 'Ссылка действует 24 часа. Если вы не регистрировались, просто проигнорируйте это письмо.',
    showSteps: false,
  })
}
