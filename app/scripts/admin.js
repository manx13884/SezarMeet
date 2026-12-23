#!/usr/bin/env node
import { StateStore } from '../lib/store.js';

const store = new StateStore();
const [, , cmd, ...args] = process.argv;

function usage() {
  console.log(`Secure Room Admin CLI

Commands:
  show-pairing-code
  rotate-pairing-code
  add-user <username> <password> [admin|host|user] [displayName]
  list-users
  reset-password <username> <newPassword>
  set-role <username> <admin|host|user>
  delete-user <username>
  create-invite <room> [ttlHours=24] [maxUses=4] [guest|host]
  list-invites
  revoke-invite <inviteId>
`);
}

try {
  switch (cmd) {
    case 'show-pairing-code':
      console.log(`Server Pairing Code: ${store.getPairingCode()}`);
      break;
    case 'rotate-pairing-code':
      console.log(`New Server Pairing Code: ${store.rotatePairingCode()}`);
      break;
    case 'add-user': {
      const [username, password, role = 'user', ...nameParts] = args;
      if (!username || !password) {
        usage();
        process.exit(1);
      }
      const user = store.createUser({
        username,
        password,
        role,
        displayName: nameParts.join(' ') || username,
      });
      console.log('Created user:', user);
      break;
    }
    case 'list-users':
      console.table(store.listUsers());
      break;
    case 'reset-password': {
      const [username, newPass] = args;
      const user = store.findUserByUsername(username);
      if (!user) throw new Error(`User "${username}" not found.`);
      store.updateUserPassword(user.id, newPass);
      console.log(`Password reset for "${user.username}" (old sessions revoked).`);
      break;
    }
    case 'set-role': {
      const [username, role] = args;
      const user = store.findUserByUsername(username);
      if (!user) throw new Error(`User "${username}" not found.`);
      store.setUserRole(user.id, role);
      console.log(`Updated role for "${user.username}" -> ${role}`);
      break;
    }
    case 'delete-user': {
      const [username] = args;
      const user = store.findUserByUsername(username);
      if (!user) throw new Error(`User "${username}" not found.`);
      store.deleteUser(user.id);
      console.log(`Deleted user "${user.username}".`);
      break;
    }
    case 'create-invite': {
      const [room = 'team-room', ttlHours = '24', maxUses = '4', role = 'guest'] = args;
      const inv = store.createInvite({
        room: room.toLowerCase(),
        ttlHours: Number(ttlHours),
        maxUses: Number(maxUses),
        role,
        createdBy: 'cli-admin',
      });
      console.log('Created invite:', inv);
      break;
    }
    case 'list-invites':
      console.table(store.listInvites());
      break;
    case 'revoke-invite': {
      const [id] = args;
      if (!store.revokeInvite(id)) throw new Error(`Invite "${id}" not found.`);
      console.log(`Revoked invite "${id}".`);
      break;
    }
    default:
      usage();
      process.exit(cmd ? 1 : 0);
  }
} catch (err) {
  console.error('Error:', err.message);
  process.exit(1);
}
