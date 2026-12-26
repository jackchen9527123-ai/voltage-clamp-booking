import {connect} from './database.mjs'
import './build.mjs'
export const env=connect(':memory:')
