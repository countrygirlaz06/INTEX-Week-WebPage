const type = document.querySelector('#type');
const country = document.querySelector('#country');

if (type && country) {
  const conditionalFields = document.querySelectorAll('[data-types]');
  const paths = document.querySelectorAll('[data-inquiry-type]');
  const location = document.querySelector('#location');
  const locationLabel = document.querySelector('label[for="location"]');

  function updateType() {
    for (const group of conditionalFields) {
      const visible = group.dataset.types.split(' ').includes(type.value);
      const required = group.dataset.requiredTypes?.split(' ').includes(type.value) ?? false;
      group.hidden = !visible;

      for (const input of group.querySelectorAll('input, select')) {
        input.disabled = !visible;
        input.required = required;
      }
      if (group.dataset.requiredTypes) {
        for (const hint of group.querySelectorAll('label span')) {
          hint.textContent = ' (if applicable)';
          hint.hidden = required;
        }
      }
    }

    for (const link of paths) {
      const selected = link.dataset.inquiryType === type.value;
      link.classList.toggle('selected', selected);
      if (selected) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  }

  function updateLocation() {
    const otherCountry = country.value === 'Other';
    location.required = otherCountry;
    location.autocomplete = otherCountry ? 'country-name' : 'address-level1';
    locationLabel.textContent = otherCountry ? 'Country name' : 'State or province';

    if (!otherCountry) {
      const optional = document.createElement('span');
      optional.textContent = ' (optional)';
      locationLabel.append(optional);
    }
  }

  type.addEventListener('change', updateType);
  country.addEventListener('change', updateLocation);

  for (const link of paths) {
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      type.value = link.dataset.inquiryType;
      updateType();
      document.querySelector('#inquiry-form').scrollIntoView();
      type.focus({ preventScroll: true });
    });
  }

  updateType();
  updateLocation();
}

document.querySelector('[data-focus-on-load]')?.focus();
