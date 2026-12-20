# DERMO patient experience and visual design research

Research reviewed on 20 December 2026. This is a focused benchmark of representative hospital and health-system experiences, not a claim to have audited every hospital website.

## Reference patterns

- **Mayo Clinic**: the homepage foregrounds patient tasks such as requesting an appointment, logging into a patient account, and searching conditions. The experience balances institutional credibility with a clear next action.
  - https://www.mayoclinic.org/default.asp?lang=en
  - https://www.mayoclinic.org/scheduling-an-appointment-online/vid-20521112
- **Cleveland Clinic**: strong patient-oriented shortcuts to finding a doctor, locations/directions, and appointments; useful as a navigation and task-prioritisation reference.
  - https://my.clevelandclinic.org/
- **Mount Sinai**: connects doctor discovery, appointment scheduling, and mobile patient tools, including filters for availability and location.
  - https://www.mountsinai.org/about/patient-tools-and-resources
- **NHS England**: recommends plain language, meaningful headings, short action-oriented links, key tasks near the top of the homepage, and easy-to-find appointments/contact/hours.
  - https://www.england.nhs.uk/long-read/creating-a-highly-usable-and-accessible-gp-website-for-patients/
- **NHS hospital patient portals**: appointment information should be easy to access on mobile and desktop, with clear next steps, supporting information, and a readable letter format.
  - https://www.uhliverpool.nhs.uk/patients-and-visitors/patient-engagement-portal
  - https://www.stgeorges.nhs.uk/mycare-st-georges-patient-portal/
- **NHS appointment-letter guidance**: a letter should reduce uncertainty by making the date, time, purpose, location, contact and practical arrival information easy to find.
  - https://nwssp.nhs.wales/ourservices/specialist-estates-services/specialist-estates-services-documents/other-estates-related-guidance/wayfinding-2nd-edition/

## Design decisions applied

1. Lead with patient tasks: book, understand consultation categories, check hours, find the clinic, and retrieve an existing appointment.
2. Use calm clinical colours, strong contrast, readable typography, generous spacing, and a consistent responsive layout rather than decorative effects that compete with care information.
3. Keep booking steps visible and predictable: concern, time, patient details, review.
4. Use plain language and descriptive action labels; preserve keyboard focus, skip navigation, form labels, live feedback and reduced-motion support.
5. Do not invent doctor credentials, clinic location, ratings, patient testimonials, insurance coverage, or clinical claims. Unverified clinic details remain hidden until the clinic confirms them.
6. Make the appointment confirmation scannable: status, reference, patient details, consultation, date/time in IST, contact/location, arrival guidance, and a clear note that it is not a prescription or medical certificate.
7. Keep the private access code separate from the printable appointment document.

## Limitations / items requiring clinic input

- No doctor photo, portrait, registration number, rating, patient review, accreditation, or treatment claim is added without verified source material.
- The public booking system does not send SMS, WhatsApp or email notifications in its current configuration.
- The appointment PDF is a booking record. It is not a clinical instruction sheet, prescription, or medical certificate.
- Clinic staff must verify the actual address, credentials, privacy notice and retention policy before enabling online booking.
