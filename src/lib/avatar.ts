export type Gender = "MALE" | "FEMALE" | null | undefined;

const MALE_AVATARS = [1, 2, 3, 4, 5].map(
	n => `/images/avt/avatar-male-${n}.png`,
);
const FEMALE_AVATARS = [1, 2, 3, 4].map(
	n => `/images/avt/avatar-female-${n}.png`,
);

export const MALE_AVATAR = MALE_AVATARS[0];
export const FEMALE_AVATAR = FEMALE_AVATARS[0];

const hashSeed = (seed: string | number) => {
	const value = String(seed);
	let hash = 0;
	for (let index = 0; index < value.length; index += 1) {
		hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
	}
	return hash;
};

/**
 * Ảnh mặc định chọn theo giới tính. Nếu có seed (id/username) thì chọn ổn định
 * một ảnh trong bộ ảnh của giới tính đó, để các tài khoản mới có ảnh khác nhau.
 */
export const defaultAvatar = (
	gender?: string | null,
	seed?: string | number | null,
) => {
	const female = String(gender || "").toUpperCase() === "FEMALE";
	const files = female ? FEMALE_AVATARS : MALE_AVATARS;
	if (seed === null || seed === undefined || seed === "") return files[0];
	return files[hashSeed(seed) % files.length];
};

export const resolveUserAvatar = (
	user:
		| {
				id?: number | string;
				username?: string | null;
				avatarUrl?: string | null;
				gender?: string | null;
		  }
		| null
		| undefined,
) => {
	if (!user) return MALE_AVATAR;
	return (
		user.avatarUrl ||
		defaultAvatar(user.gender, user.id ?? user.username ?? null)
	);
};
