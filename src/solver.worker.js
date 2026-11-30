import { solve } from './solver.js';
self.onmessage = ({ data }) => {
  try {
    const result = solve(data.state, data.options, progress => self.postMessage({ type: 'progress', progress }));
    self.postMessage({ type: 'result', result });
  } catch (error) { self.postMessage({ type: 'error', message: error.message }); }
};
