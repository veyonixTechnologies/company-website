'use strict';
/*
 * Starting content used the first time the server runs (and by the one-time
 * update in server.js for sites created before version 2).
 * After that, everything is edited from the admin panel and saved in data/content.json.
 */
const { randomUUID } = require('crypto');
const seedProjects = require('./seed-projects');

const CONTENT_VERSION = 6;

const chatbotSettings = () => ({
  name: 'VEYONIX AI ASSISTANT',
  welcome: "Hello! Welcome to Veyonix Technologies. I'm here to help you learn about our company, projects, services, and internship opportunities. How can I assist you today?",
  suggestions: ['What does Veyonix do?', 'Show your projects', 'Do you offer internships?', 'How can I contact you?'],
  enabled: true,
});

/*
 * Chatbot knowledge base. Each entry is matched against visitor questions using
 * its keywords. Project, service and contact answers are built automatically from
 * the rest of the site data, so they never need to be repeated here.
 * Entries with an empty-information answer (founder, CEO, founding date) are
 * placeholders: fill them in from the admin panel when you want them answered.
 */
const kb = (topic, keywords, answer, showContact = false, link = '') => ({ id: randomUUID(), topic, keywords, answer, showContact, link });
const chatKnowledge = () => [
  kb('About Veyonix Technologies', ['what is veyonix', 'about veyonix', 'about your company', 'about the company', 'who are you', 'tell me about veyonix', 'veyonix technologies', 'what kind of company'],
    'Veyonix Technologies is a software and hardware technology startup. We develop software applications, intelligent hardware systems, AI-powered solutions and IoT-based technology to solve real-world problems. We are MSME / Udyam registered.'),
  kb('What the company does', ['what do you do', 'what does veyonix do', 'what does the company do', 'areas', 'what do you work on', 'specialise', 'specialize', 'expertise', 'technologies'],
    'We work across software development, website and application development, AI and machine learning, IoT, embedded systems, hardware development and smart automation. We build our own products and also take on custom software and hardware projects.'),
  kb('Company establishment date', ['established', 'founded when', 'when was', 'when did', 'started', 'founding date', 'year founded', 'history', 'how old'],
    'The company founding date has not been added to this assistant yet. For company details, please contact us directly.', true),
  kb('Founder', ['founder', 'founded by', 'who founded', 'owner', 'who started'],
    require('./seed-team').FOUNDER_ANSWER),
  kb('CEO', ['ceo', 'chief executive', 'who is the ceo', 'head of the company', 'managing director'],
    require('./seed-team').CEO_ANSWER, true),
  kb('Internships', ['internship', 'internships', 'intern', 'student', 'students', 'training', 'apply', 'trainee'],
    'Yes, we offer internships in Web Development, Artificial Intelligence, Machine Learning and Python Development. Create a free account or sign in, then apply on our Internship page. Each person can apply once, and you can follow the status of your application from your account.', false, '/internship.html'),
  kb('Booking a service', ['book a service', 'booking', 'book', 'request a service', 'hire', 'automation project', 'build for me'],
    'You can request a service on our Book a Service page. Sign in or create a free account, then describe what you need. Our team will contact you, and you can follow the status of your request from your account.', true, '/book.html'),
  kb('Registration', ['msme', 'udyam', 'registered', 'registration', 'legal', 'government'],
    'Veyonix Technologies is MSME / Udyam registered.'),
  kb('Website and domain', ['website', 'domain', 'web address', 'url'],
    'Our website is veyonixtechnologies.in.'),
];

const svc = (title, description) => ({ id: randomUUID(), title, description });

const softwareServices = () => [
  svc('Website Development', 'Fast, responsive websites that work well on phones and are easy to keep up to date.'),
  svc('Web Application Development', 'Browser-based applications with user accounts, roles and a database behind them.'),
  svc('Custom Software Development', 'Software built around a specific process, problem or workflow in your organisation.'),
  svc('Mobile Application Development', 'Android and cross-platform apps, including apps that work with our hardware.'),
  svc('AI-Based Application Development', 'Applications that use artificial intelligence to automate or assist with real tasks.'),
  svc('Machine Learning Solutions', 'Models trained on your data to classify, predict or detect patterns.'),
  svc('Database Development', 'Database design and development for storing and organising your data reliably.'),
  svc('Business Automation Solutions', 'Software that removes repetitive manual work from everyday business operations.'),
];

const hardwareServices = () => [
  svc('IoT-Based Solutions', 'Connected devices that collect data and can be monitored or controlled remotely.'),
  svc('Embedded Systems Development', 'Microcontroller-based systems with firmware written for the job they need to do.'),
  svc('Arduino-Based Projects', 'Projects and prototypes built on the Arduino platform.'),
  svc('Smart Automation', 'Sensor-driven automation for homes, buildings and small industrial setups.'),
  svc('Electronic Hardware Prototyping', 'Working electronic prototypes you can test and demonstrate.'),
  svc('Sensor-Based Systems', 'Systems that measure light, temperature, weather and other conditions and act on them.'),
  svc('Hardware and Software Integration', 'Devices, firmware and apps designed to work together as one system.'),
];

module.exports = () => ({
  version: CONTENT_VERSION,
  settings: {
    email: 'veyonixtechnologies@gmail.com',
    phone: '+91 9597693310',
    address: '',
    hours: '',
    linkedin: '',
    github: '',
    instagram: 'https://www.instagram.com/veyonixtechnologies/',
    whatsapp: '+91 9597693310',
    logo: '',
    heroImage: '',
  },

  // Overrides for page text. Empty means each page shows the text written in its HTML.
  text: {},

  softwareServices: softwareServices(),
  hardwareServices: hardwareServices(),

  softwareTech: ['HTML and CSS', 'JavaScript', 'React', 'Node.js', 'Python', 'Flutter', 'Android', 'MySQL', 'MongoDB', 'Firebase'],
  hardwareTech: ['Arduino', 'ESP32', 'Raspberry Pi', 'Embedded C and C++', 'MicroPython', 'Sensors and actuators', 'IoT platforms'],

  faqs: [
    { id: randomUUID(), question: 'Do you charge for the first discussion?', answer: 'No. The first conversation about your requirements is free and does not commit you to anything.' },
    { id: randomUUID(), question: 'Can you do a project that needs both a device and an app?', answer: 'Yes. We can design the hardware, write the firmware and build the app or dashboard that works with it.' },
    { id: randomUUID(), question: 'How do you price a project?', answer: 'It depends on the scope and timeline. After we understand what you need, we send a written estimate broken into stages.' },
    { id: randomUUID(), question: 'Do you support the work after delivery?', answer: 'Yes. We can fix issues, make updates and agree an ongoing support arrangement if you need one.' },
  ],

  projects: seedProjects(),
  team: [],

  chatbot: chatbotSettings(),
  chatKnowledge: chatKnowledge(),
});

module.exports.CONTENT_VERSION = CONTENT_VERSION;
module.exports.softwareServices = softwareServices;
module.exports.hardwareServices = hardwareServices;
// Titles of the first version's default services, used to detect untouched lists.
module.exports.V1_SOFTWARE_TITLES = ['Websites', 'Web applications', 'Mobile apps', 'Dashboards', 'APIs and integrations', 'Maintenance'];
module.exports.V1_HARDWARE_TITLES = ['Embedded systems', 'Firmware', 'IoT devices', 'Circuit and PCB design', 'Automation', 'Prototyping'];
module.exports.chatbotSettings = chatbotSettings;
module.exports.chatKnowledge = chatKnowledge;
