import config from 'eslint-config-mourner';

export default [
	...config,
	{rules: {'@stylistic/indent': ['error', 'tab'], '@stylistic/no-tabs': 'off'}},
	// The steps of a drag go one after the other.
	{files: ['test/**'], rules: {'no-await-in-loop': 'off'}}
];
