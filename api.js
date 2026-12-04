export class ApiError extends Error {
  constructor(code, message, { status = 0, retryable = false, cause } = {}) {
    super(message, { cause });
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export function createApi({ url, key, rpcBase } = {}) {
  const baseUrl = rpcBase || (url && `${url.replace(/\/+$/, '')}/rest/v1/rpc`);
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.apikey = key;
  if (key?.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;

  async function rpc(method, parameters) {
    if (!baseUrl) throw new ApiError('NOT_CONFIGURED', 'The shared service is not configured.');

    let response;
    let body;
    try {
      response = await fetch(`${baseUrl.replace(/\/+$/, '')}/${method}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(parameters),
        signal: AbortSignal.timeout(12000)
      });
      body = await response.text();
    } catch (cause) {
      throw new ApiError('NETWORK', 'The shared service could not be reached.', { retryable: true, cause });
    }

    let data;
    try {
      data = body ? JSON.parse(body) : null;
    } catch (cause) {
      if (response.ok) {
        throw new ApiError('INVALID_RESPONSE', 'The shared service returned an invalid response.', {
          status: response.status,
          cause
        });
      }
    }
    if (response.ok) return data;

    const code = typeof data?.message === 'string' && /^[a-z]+(?:_[a-z]+)+$/i.test(data.message)
      ? data.message
      : data?.code || `HTTP_${response.status}`;
    throw new ApiError(code, data?.message || 'The shared service rejected the request.', {
      status: response.status,
      retryable: response.status === 408 || response.status === 429 || response.status >= 500
    });
  }

  return {
    groups: (token) => rpc('game_groups', { p_token: token }),
    register: (token, name) => rpc('game_register', { p_token: token, p_name: name }),
    state: (token, group = null) => rpc('game_state', { p_token: token, p_group: group }),
    poll: (token, group = null) => rpc('game_poll', { p_token: token, p_group: group }),
    enter: (token, group, name, icon) => rpc('game_enter', {
      p_token: token, p_group: group, p_name: name, p_icon: icon
    }),
    claim: (token, group, member) => rpc('game_claim', { p_token: token, p_group: group, p_member: member }),
    setIcon: (token, icon) => rpc('game_set_icon', { p_token: token, p_icon: icon }),
    rename: (token, name) => rpc('game_rename', { p_token: token, p_name: name }),
    renameInGroup: (token, group, name) => rpc('game_rename_in_group', {
      p_token: token, p_group: group, p_name: name
    }),
    joinAs: (token, group, name) => rpc('game_join_as', { p_token: token, p_group: group, p_name: name }),
    setCounts: (token, donuts, latkes) => rpc('game_set_counts', {
      p_token: token, p_donuts: donuts ?? null, p_latkes: latkes ?? null
    }),
    async increment(token, food, actionId = crypto.randomUUID()) {
      const parameters = { p_token: token, p_food: food, p_action: actionId };
      try {
        return await rpc('game_increment', parameters);
      } catch (error) {
        if (!error.retryable) throw error;
        return rpc('game_increment', parameters);
      }
    },
    createGroup: (token, name, groupId) => rpc('game_create_group', {
      p_token: token, p_name: name, p_group: groupId
    }),
    inviteInfo: (group) => rpc('game_invite_info', { p_group: group }),
    joinGroup: (token, group) => rpc('game_join_group', { p_token: token, p_group: group }),
    updateGroup: (token, group, name, image) => rpc('game_update_group', {
      p_token: token, p_group: group, p_name: name, p_image: image ?? null
    }),
    deleteGroup: (token, group) => rpc('game_delete_group', { p_token: token, p_group: group }),
    removeMember: (token, group, member) => rpc('game_remove_member', {
      p_token: token, p_group: group, p_member: member
    })
  };
}
