import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { readShareState } from '../guards/auth.guard';
import { AuthService } from '../services/auth';
import { Router, RouterLink } from '@angular/router';

@Component({
  selector: 'app-login',
  imports: [FormsModule, RouterLink, MatFormFieldModule, MatInputModule],
  templateUrl: './login.html',
})
export class Login {
  private auth = inject(AuthService);
  private router = inject(Router);

  readonly shareState = readShareState();
  email = '';
  password = '';
  submitting = false;
  errorMessage = '';

  submit() {
    this.errorMessage = '';
    this.submitting = true;

    this.auth.login(this.email, this.password).subscribe({
      next: () => {
        this.submitting = false;
        void this.router.navigateByUrl(this.shareState.returnTo ?? '/');
      },
      error: (error) => {
        this.submitting = false;
        this.errorMessage = error.status === 401
          ? 'Invalid email or password.'
          : 'Could not log in. Please try again.';
      },
    });
  }
}
