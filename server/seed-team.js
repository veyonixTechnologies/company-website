'use strict';
/*
 * The founding team, added once when the team list is empty.
 * Photos are copied from server/seed-team/ into the uploads folder so they can
 * be replaced or removed from the admin panel like any other photo.
 * After that, team members are managed in the admin panel (Team members).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

const MEMBERS = [
  {
    name: 'Dhatcina Navaneeth C E',
    role: 'Founder',
    bio: 'Founder of Veyonix Technologies.',
    photo: 'dhatcina.webp',
  },
  {
    name: 'Sujeeth Sakthivel',
    role: 'Chief Executive Officer (CEO)',
    bio: 'Leads Veyonix Technologies as its Chief Executive Officer.',
    photo: 'sujeeth.webp',
  },
  {
    name: 'Devnihil',
    role: 'Software Engineer',
    bio: 'Software engineer at Veyonix Technologies.',
    photo: 'devnihil.webp',
  },
  {
    name: 'Boobesh',
    role: 'Finance Manager',
    bio: 'Manages the company finances and income at Veyonix Technologies.',
    photo: 'boobesh.webp',
  },
];

function copyPhoto(file) {
  try {
    const src = path.join(__dirname, 'seed-team', file);
    const name = crypto.randomBytes(16).toString('hex') + '.webp';
    fs.copyFileSync(src, path.join(store.UPLOAD_DIR, name));
    return '/uploads/' + name;
  } catch (err) {
    console.error('Could not copy team photo', file, err.message);
    return '';
  }
}

module.exports = () => MEMBERS.map((m) => ({
  id: crypto.randomUUID(),
  name: m.name,
  role: m.role,
  bio: m.bio,
  photo: copyPhoto(m.photo),
  linkedin: '',
  instagram: '',
  github: '',
}));

module.exports.FOUNDER_ANSWER = 'Veyonix Technologies was founded by Dhatcina Navaneeth C E.';
module.exports.CEO_ANSWER = 'Sujeeth Sakthivel is the Chief Executive Officer (CEO) of Veyonix Technologies. To discuss business with the leadership team, please use our official email or WhatsApp.';
