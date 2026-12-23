import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../services/auth';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

@Component({
  selector: 'app-login',
  imports: [FormsModule, RouterLink, MatFormFieldModule, MatInputModule],
  templateUrl: './login.html',
})
export class Login {
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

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
        const returnTo = this.route.snapshot.queryParamMap.get('returnTo');
        void this.router.navigateByUrl(returnTo && /^\/(?:demos\/(?:[a-f0-9]{24}|new)|s\/[a-z0-9_-]{43})$/i.test(returnTo) ? returnTo : '/');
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
