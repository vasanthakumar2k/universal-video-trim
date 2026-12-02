package com.universalvideotrim

import androidx.core.content.FileProvider

/** Dedicated subclass so the provider never clashes with other libraries' FileProviders. */
class UniversalVideoTrimFileProvider : FileProvider()
