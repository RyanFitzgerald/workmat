// These functions run only in the approved HTML preview. They do not use a network or framework.
function createBase(defaults) {
  const element = (tag, className, text) => {
    const el = document.createElement(tag)
    if (className) el.className = className
    if (text != null) el.textContent = String(text)
    return el
  }
  function action(label, variant = 'secondary') {
    const el = element('button', 'wm-base wm-button wm-' + variant, label)
    el.type = 'button'
    return el
  }
  function field(tag, props) {
    const wrap = element('label', 'wm-base wm-field')
    const control = element(tag, 'wm-input')
    if (props.label) wrap.append(element('span', '', props.label))
    if (tag === 'select') {
      for (const name of props.options) control.add(new Option(name, name, false, name === props.selected))
    } else {
      control.placeholder = props.placeholder
      control.value = props.value
    }
    control.disabled = props.disabled
    wrap.append(control)
    if (props.error) {
      control.setAttribute('aria-invalid', 'true')
      wrap.append(element('small', 'wm-error', props.error))
    }
    return wrap
  }
  function choice({ label, disabled, checked }, type, name) {
    const wrap = element('label', 'wm-base wm-choice')
    const control = element('input')
    control.type = type
    if (name) control.name = name
    control.checked = checked
    control.disabled = disabled
    wrap.append(control, document.createTextNode(label))
    return wrap
  }
  let group = 0
  const components = {
    button({ label, variant, size, disabled, loading }) {
      const el = action(loading ? 'Loading…' : label, variant)
      el.disabled = disabled || loading
      if (loading) el.setAttribute('aria-busy', 'true')
      if (size === 'compact') el.classList.add('wm-compact')
      return el
    },
    textInput: (props) => field('input', props),
    textArea: (props) => field('textarea', props),
    select: (props) => field('select', props),
    search({ placeholder, value, disabled }) {
      const el = element('input', 'wm-base wm-input wm-search')
      el.type = 'search'
      el.placeholder = placeholder
      el.setAttribute('aria-label', placeholder || 'Search')
      el.value = value
      el.disabled = disabled
      return el
    },
    checkbox: (props) => choice(props, 'checkbox'),
    radioGroup({ options, disabled, selected, label }) {
      const el = element('fieldset', 'wm-base wm-group')
      el.append(element('legend', '', label))
      const name = 'wm-radio-' + ++group
      for (const option of options)
        el.append(choice({ label: option, disabled, checked: selected === option }, 'radio', name))
      return el
    },
    toggle({ label, checked, disabled }) {
      const el = element('button', 'wm-base wm-toggle', label)
      el.type = 'button'
      el.setAttribute('role', 'switch')
      el.setAttribute('aria-checked', String(checked))
      el.disabled = disabled
      el.addEventListener('click', () =>
        el.setAttribute('aria-checked', String(el.getAttribute('aria-checked') !== 'true')),
      )
      return el
    },
    tabs({ labels, selected }) {
      const el = element('div', 'wm-base wm-tabs')
      el.setAttribute('role', 'group')
      el.setAttribute('aria-label', 'Views')
      const buttons = labels.map((label) => action(label, 'quiet'))
      function activate(index) {
        buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)))
      }
      buttons.forEach((button, i) => {
        button.addEventListener('click', () => activate(i))
        el.append(button)
      })
      activate(Math.max(0, labels.indexOf(selected)))
      return el
    },
    pagination({ page, pages }) {
      const el = element('nav', 'wm-base wm-pagination')
      el.setAttribute('aria-label', 'Pages')
      const previous = action('Previous'),
        next = action('Next'),
        status = element('output')
      pages = Math.max(1, pages)
      function select(value) {
        page = Math.min(pages, Math.max(1, value))
        status.textContent = page + ' of ' + pages
        previous.disabled = page === 1
        next.disabled = page === pages
      }
      previous.addEventListener('click', () => select(page - 1))
      next.addEventListener('click', () => select(page + 1))
      select(page)
      el.append(previous, status, next)
      return el
    },
    table({ caption, columns, rows, compact, empty }) {
      const box = element('div', 'wm-base wm-table' + (compact ? ' wm-compact' : ''))
      const table = element('table')
      table.createCaption().textContent = caption
      const header = table.createTHead().insertRow()
      for (const label of columns) {
        const th = element('th', '', label)
        th.scope = 'col'
        header.append(th)
      }
      const body = table.createTBody()
      for (const values of rows) {
        const row = body.insertRow()
        columns.forEach((_, index) => (row.insertCell().textContent = String(values?.[index] ?? '')))
      }
      if (!rows.length) {
        const message = body.insertRow().insertCell()
        message.colSpan = columns.length || 1
        message.textContent = empty
      }
      box.append(table)
      return box
    },
    card({ title, body }) {
      const el = element('article', 'wm-base wm-card')
      el.append(element('strong', '', title), element('p', '', body))
      return el
    },
    badge({ label, tone }) {
      return element('span', 'wm-base wm-badge wm-' + tone, label)
    },
    alert({ title, message, tone }) {
      const el = element('div', 'wm-base wm-alert wm-' + tone)
      el.setAttribute('role', tone === 'error' ? 'alert' : 'status')
      el.append(element('strong', '', title), element('p', '', message))
      return el
    },
    progress({ label, percent }) {
      const el = element('label', 'wm-base wm-field')
      const bar = element('progress')
      bar.max = 100
      bar.value = percent
      el.append(document.createTextNode(label + ' · ' + Math.round(bar.value) + '%'), bar)
      return el
    },
    dialog({ trigger, title, body, confirm, cancel }) {
      const el = element('div', 'wm-base wm-dialog')
      const open = action(trigger),
        modal = element('dialog'),
        no = action(cancel),
        yes = action(confirm, 'primary')
      modal.setAttribute('aria-label', title)
      const actions = element('div', 'wm-buttons')
      actions.append(no, yes)
      modal.append(element('strong', '', title), element('p', '', body), actions)
      open.addEventListener('click', () => modal.showModal())
      no.addEventListener('click', () => modal.close('cancel'))
      yes.addEventListener('click', () => modal.close('confirm'))
      el.append(open, modal)
      return el
    },
  }
  return Object.fromEntries(
    Object.entries(components).map(([name, build]) => [
      name,
      (props = {}) => build({ ...defaults[name], ...props }),
    ]),
  )
}
