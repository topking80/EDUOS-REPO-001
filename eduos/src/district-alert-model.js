// SAFE-06 slice 1: the fixed list of district alert messages. A district alert is never free text, and
// no audience is told the reason beyond this wording: no student, staff, room or place details.
export const DISTRICT_ALERT_CODES = ["weather", "intruder", "utility_outage", "secure_area"];

export const DISTRICT_ALERT_LABEL = {
  weather: "Severe weather",
  intruder: "Safety concern near schools",
  utility_outage: "Utility outage",
  secure_area: "Secure the area"
};

const STAFF = {
  weather: "The district has issued a weather alert. Follow your school's weather plan and wait for the district's all-clear.",
  intruder: "The district has issued a safety alert. Follow your school's plan and wait for the district's all-clear.",
  utility_outage: "The district reports a utility outage. Follow your school's plan and wait for an update.",
  secure_area: "The district asks schools to secure the area. Keep doors locked and wait for the district's all-clear."
};
const FAMILY = {
  weather: "Severe weather is affecting your child's school. Staff are following the weather plan and students are with them. We will update you here.",
  intruder: "The district has issued a safety alert for your child's school. Students are with staff. Please do not come to the school. We will update you here.",
  utility_outage: "Your child's school has a utility outage. Students are with staff. We will update you here.",
  secure_area: "Your child's school is securing the area. Students are with staff. Please do not come to the school. We will update you here."
};
const STUDENT = {
  weather: "Stay with your teacher and listen for instructions.",
  intruder: "Stay with your teacher and listen for instructions. You are safe with your teacher.",
  utility_outage: "Stay with your teacher. Class may be different today.",
  secure_area: "Stay with your teacher. Wait for an adult to tell you it's safe."
};

export function districtAlertMessage(code, audience) {
  const table = { family: FAMILY, student: STUDENT }[audience] || STAFF;
  return table[code] || "";
}
